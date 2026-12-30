// [Atlas] A40 : la température du processeur. Windows ne la donne qu'à un programme administrateur : celui-ci dort,
// et ne lit le processeur que quand le serveur d'Atlas ouvre son canal (\\.\pipe\atlas-cpu). Il n'accepte aucun ordre.
using System;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using LibreHardwareMonitor.Hardware;

static class AtlasCpu
{
    static void Main(string[] args)
    {
        var computer = new Computer { IsCpuEnabled = true };
        computer.Open();
        if (args.Contains("--once"))
        {
            File.WriteAllText(args[1], Read(computer));
            return;
        }
        var access = new PipeSecurity();
        access.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
            PipeAccessRights.FullControl, AccessControlType.Deny));
        access.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,
            PipeAccessRights.FullControl, AccessControlType.Allow));
        while (true)
        {
            try
            {
                using (var pipe = new NamedPipeServerStream("atlas-cpu", PipeDirection.Out, 1,
                    PipeTransmissionMode.Byte, PipeOptions.None, 0, 0, access))
                {
                    pipe.WaitForConnection();
                    var answer = Encoding.UTF8.GetBytes(Read(computer));
                    pipe.Write(answer, 0, answer.Length);
                    pipe.WaitForPipeDrain();
                }
            }
            catch (IOException)
            {
                // Atlas est parti avant la réponse, ou une autre copie tient le canal.
                Thread.Sleep(1000);
            }
        }
    }

    // « CPU Package » : le processeur entier, son cœur le plus chaud compris.
    static string Read(Computer computer)
    {
        foreach (var part in computer.Hardware) part.Update();
        var sensor = computer.Hardware.SelectMany(part => part.Sensors)
            .FirstOrDefault(one => one.SensorType == SensorType.Temperature && one.Name == "CPU Package");
        var value = sensor == null ? null : sensor.Value;
        return "{\"temperature\":" + (value > 0 ? value.Value.ToString("0.0", CultureInfo.InvariantCulture) : "null") + "}";
    }
}
