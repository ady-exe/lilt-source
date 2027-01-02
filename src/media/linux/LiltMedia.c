/*
 * LiltMedia for Linux: a small MPRIS (D-Bus) helper for the Spotify desktop
 * app. It polls org.mpris.MediaPlayer2.Player and prints one compact JSON line
 * per sample, matching the Windows helper protocol. Playback commands arrive
 * as JSON lines on stdin:
 *   {"id":1,"action":"playPause"}
 *   {"id":2,"action":"next"}
 *   {"id":3,"action":"previous"}
 *   {"id":4,"action":"seek","positionMs":12345}
 * Replies are {"id":N,"ok":true} or {"id":N,"ok":false,"error":"..."}.
 *
 * Build: gcc -O2 -Wall -Wextra -o lilt-media LiltMedia.c $(pkg-config --cflags --libs gio-2.0)
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <gio/gio.h>
#include <glib.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <unistd.h>

#define MPRIS_PREFIX "org.mpris.MediaPlayer2."
#define MPRIS_PATH "/org/mpris/MediaPlayer2"
#define MPRIS_PLAYER "org.mpris.MediaPlayer2.Player"

static volatile sig_atomic_t running = 1;

static void on_signal(int signal_number)
{
    (void)signal_number;
    running = 0;
}

static void print_json_string(FILE *out, const char *value)
{
    const unsigned char *p = (const unsigned char *)(value != NULL ? value : "");
    fputc('"', out);
    while (*p != '\0')
    {
        unsigned char c = *p++;
        switch (c)
        {
            case '"': fputs("\\\"", out); break;
            case '\\': fputs("\\\\", out); break;
            case '\b': fputs("\\b", out); break;
            case '\f': fputs("\\f", out); break;
            case '\n': fputs("\\n", out); break;
            case '\r': fputs("\\r", out); break;
            case '\t': fputs("\\t", out); break;
            default:
                if (c < 0x20)
                {
                    fprintf(out, "\\u%04x", (unsigned int)c);
                }
                else
                {
                    fputc((int)c, out);
                }
                break;
        }
    }
    fputc('"', out);
}

static void send_error(const char *message)
{
    fputs("{\"ok\":false,\"error\":", stdout);
    print_json_string(stdout, message != NULL ? message : "Linux media lookup failed.");
    fputs("}\n", stdout);
    fflush(stdout);
}

static void send_empty(void)
{
    fputs("{\"ok\":true,\"found\":false}\n", stdout);
    fflush(stdout);
}

static char *find_spotify_player(GDBusConnection *bus, const char *forced, GError **error)
{
    if (forced != NULL && forced[0] != '\0') return g_strdup(forced);
    GVariant *reply = g_dbus_connection_call_sync(
        bus,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "ListNames",
        NULL,
        G_VARIANT_TYPE("(as)"),
        G_DBUS_CALL_FLAGS_NONE,
        1000,
        NULL,
        error);
    if (reply == NULL) return NULL;

    GVariantIter *iter = NULL;
    const gchar *name = NULL;
    char *fallback = NULL;
    char *exact = NULL;
    g_variant_get(reply, "(as)", &iter);
    while (g_variant_iter_loop(iter, "&s", &name))
    {
        if (!g_str_has_prefix(name, MPRIS_PREFIX)) continue;
        char *lower = g_ascii_strdown(name, -1);
        gboolean spotify = strstr(lower, "spotify") != NULL;
        g_free(lower);
        if (!spotify) continue;
        if (g_strcmp0(name, "org.mpris.MediaPlayer2.spotify") == 0)
        {
            g_free(exact);
            exact = g_strdup(name);
        }
        else if (fallback == NULL)
        {
            fallback = g_strdup(name);
        }
    }
    g_variant_iter_free(iter);
    g_variant_unref(reply);
    if (exact != NULL)
    {
        g_free(fallback);
        return exact;
    }
    return fallback;
}

static GVariant *get_player_properties(GDBusConnection *bus, const char *player, GError **error)
{
    GVariant *reply = g_dbus_connection_call_sync(
        bus,
        player,
        MPRIS_PATH,
        "org.freedesktop.DBus.Properties",
        "GetAll",
        g_variant_new("(s)", MPRIS_PLAYER),
        G_VARIANT_TYPE("(a{sv})"),
        G_DBUS_CALL_FLAGS_NONE,
        800,
        NULL,
        error);
    if (reply == NULL) return NULL;
    GVariant *properties = NULL;
    g_variant_get(reply, "(@a{sv})", &properties);
    g_variant_unref(reply);
    return properties;
}

static gboolean is_player_gone(GError *error)
{
    if (error == NULL) return FALSE;
    if (!g_dbus_error_is_remote_error(error)) return FALSE;
    char *remote = g_dbus_error_get_remote_error(error);
    if (remote == NULL) return FALSE;
    gboolean gone = g_strcmp0(remote, "org.freedesktop.DBus.Error.NameHasNoOwner") == 0
        || g_strcmp0(remote, "org.freedesktop.DBus.Error.ServiceUnknown") == 0
        || g_strcmp0(remote, "org.freedesktop.DBus.Error.UnknownMethod") == 0
        || g_strcmp0(remote, "org.freedesktop.DBus.Error.NoReply") == 0;
    g_free(remote);
    return gone;
}

static char *join_string_array(GVariant *array)
{
    if (array == NULL || !g_variant_is_of_type(array, G_VARIANT_TYPE_STRING_ARRAY)) return NULL;
    GString *joined = g_string_new(NULL);
    GVariantIter iter;
    const gchar *item = NULL;
    g_variant_iter_init(&iter, array);
    while (g_variant_iter_next(&iter, "&s", &item))
    {
        if (item == NULL || item[0] == '\0') continue;
        if (joined->len > 0) g_string_append(joined, ", ");
        g_string_append(joined, item);
    }
    if (joined->len == 0)
    {
        g_string_free(joined, TRUE);
        return NULL;
    }
    return g_string_free(joined, FALSE);
}

static char *copy_string_property(GVariant *dict, const char *key)
{
    GVariant *value = g_variant_lookup_value(dict, key, G_VARIANT_TYPE_STRING);
    if (value == NULL) return NULL;
    char *copy = g_strdup(g_variant_get_string(value, NULL));
    g_variant_unref(value);
    return copy;
}

static char *copy_object_path_property(GVariant *dict, const char *key)
{
    GVariant *value = g_variant_lookup_value(dict, key, G_VARIANT_TYPE_OBJECT_PATH);
    if (value == NULL) return NULL;
    char *copy = g_strdup(g_variant_get_string(value, NULL));
    g_variant_unref(value);
    return copy;
}

typedef struct
{
    char *player;
    gboolean has_track;
    char *track_id;
    gboolean can_seek;
    gint64 duration_us;
} PlayerState;

static void state_clear_track(PlayerState *state)
{
    g_free(state->track_id);
    state->track_id = NULL;
    state->has_track = FALSE;
    state->can_seek = FALSE;
    state->duration_us = 0;
}

static void state_clear_player(PlayerState *state)
{
    state_clear_track(state);
    g_free(state->player);
    state->player = NULL;
}

static void poll_player(GDBusConnection *bus, PlayerState *state, const char *forced)
{
    GError *error = NULL;
    if (state->player == NULL || state->player[0] == '\0')
    {
        char *found = find_spotify_player(bus, forced, &error);
        if (error != NULL)
        {
            send_error(error->message);
            g_clear_error(&error);
            return;
        }
        if (found == NULL)
        {
            state_clear_track(state);
            send_empty();
            return;
        }
        state->player = g_strdup(found);
        g_free(found);
    }

    GVariant *dict = get_player_properties(bus, state->player, &error);
    if (dict == NULL)
    {
        if (error != NULL && is_player_gone(error))
        {
            g_clear_error(&error);
            state_clear_player(state);
            send_empty();
            return;
        }
        send_error(error != NULL ? error->message : "Could not read Spotify's MPRIS properties.");
        g_clear_error(&error);
        return;
    }

    const gchar *status = NULL;
    gboolean can_control = FALSE;
    gboolean can_play = FALSE;
    gboolean can_pause = FALSE;
    gboolean can_next = FALSE;
    gboolean can_previous = FALSE;
    gboolean can_seek = FALSE;
    gint64 position_us = 0;
    g_variant_lookup(dict, "PlaybackStatus", "&s", &status);
    g_variant_lookup(dict, "CanControl", "b", &can_control);
    g_variant_lookup(dict, "CanPlay", "b", &can_play);
    g_variant_lookup(dict, "CanPause", "b", &can_pause);
    g_variant_lookup(dict, "CanGoNext", "b", &can_next);
    g_variant_lookup(dict, "CanGoPrevious", "b", &can_previous);
    g_variant_lookup(dict, "CanSeek", "b", &can_seek);
    g_variant_lookup(dict, "Position", "x", &position_us);

    GVariant *metadata = g_variant_lookup_value(dict, "Metadata", G_VARIANT_TYPE("a{sv}"));
    if (metadata == NULL)
    {
        g_variant_unref(dict);
        state_clear_track(state);
        send_empty();
        return;
    }

    char *title = copy_string_property(metadata, "xesam:title");
    char *album = copy_string_property(metadata, "xesam:album");
    char *track_id = copy_object_path_property(metadata, "mpris:trackid");
    char *artist = NULL;
    GVariant *artists = g_variant_lookup_value(metadata, "xesam:artist", G_VARIANT_TYPE_STRING_ARRAY);
    if (artists != NULL)
    {
        artist = join_string_array(artists);
        g_variant_unref(artists);
    }
    if (artist == NULL)
    {
        GVariant *album_artists = g_variant_lookup_value(metadata, "xesam:albumArtist", G_VARIANT_TYPE_STRING_ARRAY);
        if (album_artists != NULL)
        {
            artist = join_string_array(album_artists);
            g_variant_unref(album_artists);
        }
    }
    gint64 length_us = 0;
    g_variant_lookup(metadata, "mpris:length", "x", &length_us);
    g_variant_unref(metadata);

    char status_lower[32] = "";
    if (status != NULL)
    {
        size_t i = 0;
        for (; status[i] != '\0' && i + 1 < sizeof(status_lower); i++)
        {
            status_lower[i] = (char)g_ascii_tolower(status[i]);
        }
        status_lower[i] = '\0';
    }

    gboolean stopped = g_strcmp0(status_lower, "stopped") == 0 || g_strcmp0(status_lower, "closed") == 0;
    gboolean empty = (title == NULL || title[0] == '\0') && (artist == NULL || artist[0] == '\0');
    if (stopped || empty)
    {
        state_clear_track(state);
        g_free(title);
        g_free(artist);
        g_free(album);
        g_free(track_id);
        g_variant_unref(dict);
        send_empty();
        return;
    }

    if (length_us < 0) length_us = 0;
    if (position_us < 0) position_us = 0;
    if (length_us > 0 && position_us > length_us) position_us = length_us;
    gint64 duration_ms = length_us / 1000;
    gint64 position_ms = position_us / 1000;
    gint64 sampled_at = g_get_real_time() / 1000;

    state_clear_track(state);
    state->has_track = TRUE;
    state->track_id = track_id != NULL ? g_strdup(track_id) : NULL;
    state->can_seek = can_seek;
    state->duration_us = length_us;

    fputs("{\"ok\":true,\"found\":true,\"title\":", stdout);
    print_json_string(stdout, title != NULL ? title : "");
    fputs(",\"artist\":", stdout);
    print_json_string(stdout, artist != NULL ? artist : "");
    fputs(",\"album\":", stdout);
    print_json_string(stdout, album != NULL ? album : "");
    fputs(",\"status\":", stdout);
    print_json_string(stdout, status_lower[0] != '\0' ? status_lower : "paused");
    fprintf(stdout, ",\"positionMs\":%" G_GINT64_FORMAT ",\"durationMs\":%" G_GINT64_FORMAT ",\"sampledAt\":%" G_GINT64_FORMAT ",\"controls\":{\"playPause\":%s,\"next\":%s,\"previous\":%s,\"seek\":%s}}\n",
        position_ms,
        duration_ms,
        sampled_at,
        (can_control && (can_play || can_pause)) ? "true" : "false",
        (can_control && can_next) ? "true" : "false",
        (can_control && can_previous) ? "true" : "false",
        (can_control && can_seek) ? "true" : "false");
    fflush(stdout);

    g_free(title);
    g_free(artist);
    g_free(album);
    g_free(track_id);
    g_variant_unref(dict);
}

static void send_reply(gint64 id, gboolean ok, const char *message)
{
    fprintf(stdout, "{\"id\":%" G_GINT64_FORMAT ",\"ok\":%s", id, ok ? "true" : "false");
    if (!ok)
    {
        fputs(",\"error\":", stdout);
        print_json_string(stdout, message != NULL ? message : "Spotify did not accept that command.");
    }
    fputs("}\n", stdout);
    fflush(stdout);
}

static gboolean call_player_method(GDBusConnection *bus, const char *player, const char *method, GVariant *parameters, GError **error)
{
    GVariant *reply = g_dbus_connection_call_sync(
        bus,
        player,
        MPRIS_PATH,
        MPRIS_PLAYER,
        method,
        parameters,
        G_VARIANT_TYPE("()"),
        G_DBUS_CALL_FLAGS_NONE,
        2000,
        NULL,
        error);
    if (reply == NULL) return FALSE;
    g_variant_unref(reply);
    return TRUE;
}

static void execute_command(GDBusConnection *bus, PlayerState *state, const char *line)
{
    const char *id_key = strstr(line, "\"id\":");
    const char *action_key = strstr(line, "\"action\":\"");
    gint64 id = id_key != NULL ? g_ascii_strtoll(id_key + 5, NULL, 10) : 0;
    if (action_key == NULL)
    {
        send_reply(id, FALSE, "Missing command action.");
        return;
    }
    action_key += 10;
    const char *action_end = strchr(action_key, '"');
    if (action_end == NULL)
    {
        send_reply(id, FALSE, "Missing command action.");
        return;
    }
    char action[32];
    size_t action_len = (size_t)(action_end - action_key);
    if (action_len >= sizeof(action)) action_len = sizeof(action) - 1;
    memcpy(action, action_key, action_len);
    action[action_len] = '\0';

    if (g_strcmp0(action, "quit") == 0)
    {
        running = 0;
        send_reply(id, TRUE, NULL);
        return;
    }

    if (state->player == NULL || state->player[0] == '\0')
    {
        send_reply(id, FALSE, "Spotify is not connected yet. Give it a moment and try again.");
        return;
    }

    GError *error = NULL;
    if (g_strcmp0(action, "playPause") == 0 || g_strcmp0(action, "next") == 0 || g_strcmp0(action, "previous") == 0)
    {
        const char *method = "PlayPause";
        if (g_strcmp0(action, "next") == 0) method = "Next";
        else if (g_strcmp0(action, "previous") == 0) method = "Previous";
        if (!call_player_method(bus, state->player, method, NULL, &error))
        {
            send_reply(id, FALSE, error != NULL ? error->message : "Spotify did not accept that playback command.");
            g_clear_error(&error);
            return;
        }
        send_reply(id, TRUE, NULL);
        return;
    }

    if (g_strcmp0(action, "seek") == 0)
    {
        if (!state->has_track || state->track_id == NULL || state->track_id[0] == '\0' || !state->can_seek)
        {
            send_reply(id, FALSE, "Spotify cannot change the position of this track right now.");
            return;
        }
        const char *position_key = strstr(line, "\"positionMs\":");
        double position_ms = position_key != NULL ? g_ascii_strtod(position_key + 13, NULL) : 0;
        if (!(position_ms >= 0)) position_ms = 0;
        gint64 target_us = (gint64)(position_ms * 1000.0 + 0.5);
        if (state->duration_us > 0 && target_us > state->duration_us) target_us = state->duration_us;
        GVariant *parameters = g_variant_new("(ox)", state->track_id, target_us);
        if (!call_player_method(bus, state->player, "SetPosition", parameters, &error))
        {
            send_reply(id, FALSE, error != NULL ? error->message : "Spotify could not change the song position.");
            g_clear_error(&error);
            return;
        }
        send_reply(id, TRUE, NULL);
        return;
    }

    send_reply(id, FALSE, "Unknown playback command.");
}

int main(int argc, char **argv)
{
    int poll_ms = 200;
    long parent_pid = 0;
    const char *forced_player = NULL;
    for (int i = 1; i < argc; i++)
    {
        if (g_strcmp0(argv[i], "--poll") == 0 && i + 1 < argc)
        {
            poll_ms = atoi(argv[++i]);
        }
        else if (g_strcmp0(argv[i], "--parent") == 0 && i + 1 < argc)
        {
            parent_pid = atol(argv[++i]);
        }
        else if (g_strcmp0(argv[i], "--player") == 0 && i + 1 < argc)
        {
            forced_player = argv[++i];
        }
    }
    if (poll_ms < 50) poll_ms = 50;
    if (parent_pid > 0)
    {
        prctl(PR_SET_PDEATHSIG, SIGTERM);
        if (getppid() != parent_pid) return 1;
    }

    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    signal(SIGHUP, on_signal);
    setvbuf(stdout, NULL, _IOLBF, 0);

    GError *error = NULL;
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &error);
    if (bus == NULL)
    {
        char *message = g_strdup_printf("Could not connect to the D-Bus session bus: %s", error != NULL ? error->message : "unknown error");
        send_error(message);
        g_free(message);
        g_clear_error(&error);
        return 1;
    }

    fputs("{\"ok\":true,\"ready\":true}\n", stdout);
    fflush(stdout);

    int flags = fcntl(STDIN_FILENO, F_GETFL, 0);
    if (flags >= 0) fcntl(STDIN_FILENO, F_SETFL, flags | O_NONBLOCK);
    char input[65536];
    size_t input_len = 0;
    char line[4096];
    PlayerState state;
    memset(&state, 0, sizeof(state));

    while (running)
    {
        if (parent_pid > 0 && kill((pid_t)parent_pid, 0) != 0 && errno == ESRCH) break;
        struct pollfd fd;
        fd.fd = STDIN_FILENO;
        fd.events = POLLIN;
        fd.revents = 0;
        int ready = poll(&fd, 1, poll_ms);
        if (ready < 0 && errno != EINTR) break;
        if (ready > 0 && (fd.revents & (POLLIN | POLLHUP | POLLERR | POLLNVAL)))
        {
            ssize_t got = read(STDIN_FILENO, input + input_len, sizeof(input) - input_len - 1);
            if (got > 0)
            {
                input_len += (size_t)got;
                input[input_len] = '\0';
                char *start = input;
                char *newline = strchr(start, '\n');
                while (newline != NULL)
                {
                    size_t line_len = (size_t)(newline - start);
                    if (line_len >= sizeof(line)) line_len = sizeof(line) - 1;
                    memcpy(line, start, line_len);
                    line[line_len] = '\0';
                    if (line_len > 0 && line[line_len - 1] == '\r') line[line_len - 1] = '\0';
                    if (line[0] != '\0') execute_command(bus, &state, line);
                    start = newline + 1;
                    newline = strchr(start, '\n');
                }
                size_t remaining = input_len - (size_t)(start - input);
                memmove(input, start, remaining);
                input_len = remaining;
            }
            else if (got == 0)
            {
                break;
            }
            else if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)
            {
                break;
            }
        }
        if (!running) break;
        poll_player(bus, &state, forced_player);
    }

    state_clear_player(&state);
    g_object_unref(bus);
    return 0;
}
