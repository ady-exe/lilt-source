#!/usr/bin/env python3
"""Tiny mock org.mpris.MediaPlayer2.Player service for Linux helper tests."""
import json
import os
import signal
import sys

import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib

name = sys.argv[1] if len(sys.argv) > 1 else 'org.mpris.MediaPlayer2.spotify'
state_file = sys.argv[2] if len(sys.argv) > 2 else ''
events_file = sys.argv[3] if len(sys.argv) > 3 else ''

XML = """
<node>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="PlayPause"/>
    <method name="Next"/>
    <method name="Previous"/>
    <method name="SetPosition">
      <arg type="o" name="TrackId" direction="in"/>
      <arg type="x" name="Position" direction="in"/>
    </method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="CanControl" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
  </interface>
</node>
"""

DEFAULT_STATE = {
    'status': 'Playing',
    'title': 'Test Song',
    'artist': ['Test Artist'],
    'album': 'Test Album',
    'length_us': 200_000_000,
    'position_us': 42_000_000,
    'track_id': '/org/mpris/MediaPlayer2/Track/1',
    'can_control': True,
    'can_play': True,
    'can_pause': True,
    'can_next': True,
    'can_previous': True,
    'can_seek': True,
}


def current_state():
    state = dict(DEFAULT_STATE)
    if state_file and os.path.exists(state_file):
        try:
            with open(state_file, 'r', encoding='utf-8') as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                state.update(loaded)
        except Exception:
            pass
    return state


def record(event):
    if not events_file:
        return
    with open(events_file, 'a', encoding='utf-8') as handle:
        handle.write(json.dumps(event) + '\n')


def get_property(connection, sender, path, interface, prop, user_data=None):
    state = current_state()
    if prop == 'PlaybackStatus':
        return GLib.Variant('s', str(state['status']))
    if prop == 'CanControl':
        return GLib.Variant('b', bool(state['can_control']))
    if prop == 'CanPlay':
        return GLib.Variant('b', bool(state['can_play']))
    if prop == 'CanPause':
        return GLib.Variant('b', bool(state['can_pause']))
    if prop == 'CanGoNext':
        return GLib.Variant('b', bool(state['can_next']))
    if prop == 'CanGoPrevious':
        return GLib.Variant('b', bool(state['can_previous']))
    if prop == 'CanSeek':
        return GLib.Variant('b', bool(state['can_seek']))
    if prop == 'Position':
        return GLib.Variant('x', int(state['position_us']))
    if prop == 'Metadata':
        metadata = {
            'mpris:trackid': GLib.Variant('o', str(state['track_id'])),
            'mpris:length': GLib.Variant('x', int(state['length_us'])),
            'xesam:title': GLib.Variant('s', str(state['title'])),
            'xesam:artist': GLib.Variant('as', [str(item) for item in state['artist']]),
            'xesam:album': GLib.Variant('s', str(state['album'])),
        }
        return GLib.Variant('a{sv}', metadata)
    return None


def method_call(connection, sender, path, interface, method, params, invocation):
    if method == 'PlayPause':
        record({'method': 'PlayPause'})
    elif method == 'Next':
        record({'method': 'Next'})
    elif method == 'Previous':
        record({'method': 'Previous'})
    elif method == 'SetPosition':
        track_id, position = params.unpack()
        record({'method': 'SetPosition', 'trackId': track_id, 'position': int(position)})
    else:
        invocation.return_dbus_error('org.freedesktop.DBus.Error.UnknownMethod', 'Unknown method')
        return
    invocation.return_value(None)


def on_bus_acquired(connection, connection_name, user_data=None):
    node = Gio.DBusNodeInfo.new_for_xml(XML)
    connection.register_object(
        '/org/mpris/MediaPlayer2',
        node.interfaces[0],
        method_call,
        get_property,
        None,
    )
    print('READY', flush=True)


def on_name_lost(connection, connection_name, user_data=None):
    print('NAME_LOST', flush=True)
    loop.quit()


loop = GLib.MainLoop()
Gio.bus_own_name(Gio.BusType.SESSION, name, Gio.BusNameOwnerFlags.NONE, on_bus_acquired, None, on_name_lost)


def stop(*_args):
    loop.quit()


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
signal.signal(signal.SIGHUP, stop)
loop.run()
