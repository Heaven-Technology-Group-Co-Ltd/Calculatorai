Option Explicit
Dim shell, files, probe, nodePath, command, quote
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
probe = files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "bangkok.mjs")
nodePath = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If Not files.FileExists(nodePath) Then WScript.Quit 2
If Not files.FileExists(probe) Then WScript.Quit 3
quote = Chr(34)
command = quote & nodePath & quote & " " & quote & probe & quote
WScript.Quit shell.Run(command, 0, True)
