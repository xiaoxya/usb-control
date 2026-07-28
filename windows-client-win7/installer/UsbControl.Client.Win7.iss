#define AppName "USB Control Client (Windows 7)"
#define AppVersion "1.0.0"
#define ServiceName "UsbControlClientWin7"
#define PublishDir "..\artifacts\net48-win7-x64"

[Setup]
AppId={{9B47A96E-FEDE-4C22-B18B-2E2D9C8D48DB}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=USB Control
DefaultDirName={autopf}\USB Control Client Win7
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
OutputDir=..\artifacts\installer
OutputBaseFilename=UsbControl.Client.Win7.Setup-{#AppVersion}-win7-x64
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\..\windows-client\assets\usb-control-icon.ico
UninstallDisplayIcon={app}\UsbControl.Client.Win7.exe
CloseApplications=yes

[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Excludes: "appsettings.json,*.pdb"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{code:GetConfigPath}"; DestDir: "{app}"; DestName: "appsettings.json"; Flags: external ignoreversion; Check: HasConfig

[Registry]
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "UsbControlTrayWin7"; ValueData: """{app}\UsbControl.Client.Win7.exe"" --tray"; Flags: uninsdeletevalue

[Code]
var ConfigPage: TInputFileWizardPage;

function ServiceExe: String;
begin Result := ExpandConstant('{app}\UsbControl.Client.Win7.exe'); end;
function ServiceConfig: String;
begin Result := ExpandConstant('{app}\appsettings.json'); end;
function TrayConfig: String;
begin Result := ExpandConstant('{commonappdata}\USB Control Client Win7\tray-settings.json'); end;
function GetConfigPath(Param: String): String;
begin
  Result := ExpandConstant('{param:CONFIG|}');
  if (Result = '') and Assigned(ConfigPage) then Result := ConfigPage.Values[0];
end;
function HasConfig: Boolean;
begin Result := GetConfigPath('') <> ''; end;
function ValidConfig(Path: String): Boolean;
var Content: AnsiString;
begin
  Result := FileExists(Path) and LoadStringFromFile(Path, Content) and
    (Pos('"ServerUrl"', Content) > 0) and (Pos('"ClientId"', Content) > 0) and
    (Pos('"ApiKey"', Content) > 0) and (Pos('replace-after-enrollment', Content) = 0);
end;
procedure RunOrFail(FileName, Parameters, ErrorText: String);
var ResultCode: Integer;
begin
  if not Exec(FileName, Parameters, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then RaiseException(ErrorText);
end;
procedure StopService;
var ResultCode: Integer;
begin Exec(ExpandConstant('{sys}\sc.exe'), 'stop {#ServiceName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode); Sleep(1500); end;
procedure InstallService;
var ResultCode: Integer; Parameters: String;
begin
  Exec(ExpandConstant('{sys}\sc.exe'), 'query {#ServiceName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if ResultCode = 0 then Parameters := 'config {#ServiceName} binPath= "' + ServiceExe + '" start= auto'
  else Parameters := 'create {#ServiceName} binPath= "' + ServiceExe + '" start= auto DisplayName= "{#AppName}"';
  RunOrFail(ExpandConstant('{sys}\sc.exe'), Parameters, 'Unable to install Windows service.');
  RunOrFail(ExpandConstant('{sys}\sc.exe'), 'start {#ServiceName}', 'Unable to start Windows service.');
end;
procedure WriteTrayConfig;
var Raw: AnsiString;
begin
  if not LoadStringFromFile(ServiceConfig, Raw) then RaiseException('Unable to read appsettings.json.');
  ForceDirectories(ExtractFileDir(TrayConfig));
  if not SaveStringToFile(TrayConfig, Raw, False) then RaiseException('Unable to create tray configuration.');
  RunOrFail(ExpandConstant('{sys}\icacls.exe'), '"' + ServiceConfig + '" /inheritance:r /grant:r *S-1-5-18:(F) *S-1-5-32-544:(F)', 'Unable to protect service configuration.');
  RunOrFail(ExpandConstant('{sys}\icacls.exe'), '"' + TrayConfig + '" /inheritance:r /grant:r *S-1-5-18:(F) *S-1-5-32-544:(F) *S-1-5-32-545:(RX)', 'Unable to protect tray configuration.');
end;
procedure InitializeWizard;
begin
  ConfigPage := CreateInputFilePage(wpSelectDir, 'Select client configuration', 'Select appsettings.json downloaded from the management console.', 'The installer copies the configuration and protects it.');
  ConfigPage.Add('Configuration file:', 'JSON files|*.json|All files|*.*', '.json');
  if FileExists(ExpandConstant('{src}\appsettings.json')) then ConfigPage.Values[0] := ExpandConstant('{src}\appsettings.json');
end;
function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = ConfigPage.ID then begin Result := ValidConfig(GetConfigPath('')); if not Result then MsgBox('Select a valid appsettings.json downloaded from the management console.', mbError, MB_OK); end;
end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not ValidConfig(GetConfigPath('')) and not ValidConfig(ServiceConfig) then begin Result := 'A valid appsettings.json is required.'; Exit; end;
  StopService;
end;
procedure CurStepChanged(CurStep: TSetupStep);
var ResultCode: Integer;
begin
  if CurStep = ssPostInstall then begin WriteTrayConfig; InstallService; Exec(ServiceExe, '--tray', '', SW_SHOWNORMAL, ewNoWait, ResultCode); end;
end;
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then begin StopService; Exec(ExpandConstant('{sys}\sc.exe'), 'delete {#ServiceName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode); end;
end;
