using System;
using System.Runtime.InteropServices;
using System.Text;

/// <summary>
/// Starts a process on a fresh Windows desktop so unattended widget soaks do not
/// pop windows onto the active desktop. Prints the child PID, then waits for it
/// to exit and closes the desktop. Built on demand by widget-benchmark.mjs.
/// </summary>
internal static class LaunchOnDesktop
{
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateDesktop(string lpszDesktop, IntPtr lpszDevice, IntPtr pDevmode, int dwFlags, uint dwDesiredAccess, IntPtr lpsa);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    public static int Main(string[] args)
    {
        if (args.Length < 2)
        {
            Console.Error.WriteLine("usage: launch-on-desktop <desktop> <exe> [args...]");
            return 2;
        }
        string desktop = args[0];
        string exe = args[1];
        StringBuilder command = new StringBuilder();
        command.Append('"').Append(exe).Append('"');
        for (int i = 2; i < args.Length; i++)
        {
            command.Append(' ');
            if (args[i].IndexOf(' ') >= 0) command.Append('"').Append(args[i]).Append('"');
            else command.Append(args[i]);
        }
        IntPtr desk = CreateDesktop(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x000F01FF, IntPtr.Zero);
        if (desk == IntPtr.Zero)
        {
            Console.Error.WriteLine("CreateDesktop failed: " + Marshal.GetLastWin32Error());
            return 1;
        }
        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.lpDesktop = "WinSta0\\" + desktop;
        PROCESS_INFORMATION pi;
        if (!CreateProcess(exe, command, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref si, out pi))
        {
            int error = Marshal.GetLastWin32Error();
            CloseDesktop(desk);
            Console.Error.WriteLine("CreateProcess failed: " + error);
            return 1;
        }
        Console.WriteLine(pi.dwProcessId);
        Console.Out.Flush();
        WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        CloseDesktop(desk);
        return 0;
    }
}
