#define AppName "USB Control Client"
#define AppVersion "1.4.12"
#define ServiceName "UsbControlClient"
#define PublishDir "..\artifacts\win-x64-self-contained"

[Setup]
AppId={{C0BC8D63-4EF4-4DA0-9B22-A3FD6D91F786}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=USB Control
DefaultDirName={autopf}\USB Control Client
DefaultGroupName=USB Control Client
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\artifacts\installer
OutputBaseFilename=UsbControl.Client.Setup-{#AppVersion}-win-x64
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\assets\usb-control-icon.ico
UninstallDisplayIcon={app}\UsbControl.Client.exe
CloseApplications=yes
RestartApplications=no
SetupLogging=yes
VersionInfoVersion=1.4.12.0
VersionInfoCompany=USB Control
VersionInfoDescription=USB Control Client Installer
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Excludes: "appsettings.json"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{code:GetSelectedConfigPath}"; DestDir: "{app}"; DestName: "appsettings.json"; Flags: external ignoreversion; Check: HasSelectedConfig

[Registry]
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "UsbControlTray"; ValueData: """{app}\UsbControl.Client.exe"" --tray"; Flags: uninsdeletevalue

[Code]
var
  ConfigPage: TInputFileWizardPage;
  UninstallServerUrl, UninstallClientId, UninstallApiKey, UninstallToken: String;

function ServiceExecutablePath: String;
begin
  Result := ExpandConstant('{app}\UsbControl.Client.exe');
end;

function ExistingConfigPath: String;
begin
  Result := ExpandConstant('{app}\appsettings.json');
end;

function ExistingTrayConfigPath: String;
begin
  Result := ExpandConstant('{commonappdata}\USB Control Client\tray-settings.json');
end;

function GetSelectedConfigPath(Param: String): String;
begin
  Result := ExpandConstant('{param:CONFIG|}');
  if (Result = '') and Assigned(ConfigPage) then
    Result := ConfigPage.Values[0];
end;

function HasSelectedConfig: Boolean;
begin
  Result := GetSelectedConfigPath('') <> '';
end;

function ValidateConfigFile(const FileName: String; var ErrorText: String): Boolean;
var
  Content: AnsiString;
begin
  Result := False;
  if (FileName = '') or not FileExists(FileName) then
  begin
    ErrorText := '请选择从管理后台下载的 appsettings.json。';
    Exit;
  end;
  if not LoadStringFromFile(FileName, Content) then
  begin
    ErrorText := '无法读取所选配置文件。';
    Exit;
  end;
  if (Pos('"ServerUrl"', Content) = 0) or
     (Pos('"ClientId"', Content) = 0) or
     (Pos('"ApiKey"', Content) = 0) or
     (Pos('"RequestToken"', Content) = 0) then
  begin
    ErrorText := '配置文件缺少 ServerUrl、ClientId 或 ApiKey。';
    Exit;
  end;
  if (Pos('replace-after-enrollment', Content) > 0) or
     (Pos('usb-control.example.internal', Content) > 0) then
  begin
    ErrorText := '配置文件仍包含占位值，请使用管理后台注册后下载的配置。';
    Exit;
  end;
  Result := True;
end;

function EffectiveConfigIsValid(var ErrorText: String): Boolean;
var
  ConfigPath: String;
begin
  ConfigPath := GetSelectedConfigPath('');
  if ConfigPath = '' then
    ConfigPath := ExistingConfigPath;
  Result := ValidateConfigFile(ConfigPath, ErrorText);
end;

function ServiceExists: Boolean;
var
  ResultCode: Integer;
begin
  Result := Exec(ExpandConstant('{sys}\sc.exe'), 'query {#ServiceName}', '', SW_HIDE,
    ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
end;

procedure StopService;
var
  ResultCode: Integer;
begin
  if ServiceExists then
  begin
    Exec(ExpandConstant('{sys}\sc.exe'), 'stop {#ServiceName}', '', SW_HIDE,
      ewWaitUntilTerminated, ResultCode);
    Sleep(2000);
  end;
end;

procedure RequireExec(const FileName, Parameters, ErrorMessage: String);
var
  ResultCode: Integer;
begin
  if not Exec(FileName, Parameters, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or
     (ResultCode <> 0) then
    RaiseException(ErrorMessage + '（错误代码：' + IntToStr(ResultCode) + '）');
end;

procedure ProtectConfiguration;
var
  Parameters: String;
begin
  Parameters := '"' + ExistingConfigPath + '" /inheritance:r ' +
    '/grant:r *S-1-5-18:(F) *S-1-5-32-544:(F)';
  RequireExec(ExpandConstant('{sys}\icacls.exe'), Parameters,
    '无法保护客户端配置文件权限');
end;

procedure ProtectTrayConfiguration;
var
  Parameters: String;
begin
  Parameters := '"' + ExistingTrayConfigPath + '" /inheritance:r ' +
    '/grant:r *S-1-5-18:(F) *S-1-5-32-544:(F) *S-1-5-32-545:(RX)';
  RequireExec(ExpandConstant('{sys}\icacls.exe'), Parameters,
    'Unable to protect tray configuration permissions');
end;

procedure WriteTrayConfiguration; forward;

procedure InstallOrUpdateService;
var
  Parameters: String;
begin
  if ServiceExists then
    Parameters := 'config {#ServiceName} binPath= "' + ServiceExecutablePath +
      '" start= auto DisplayName= "{#AppName}"'
  else
    Parameters := 'create {#ServiceName} binPath= "' + ServiceExecutablePath +
      '" start= auto DisplayName= "{#AppName}"';
  RequireExec(ExpandConstant('{sys}\sc.exe'), Parameters,
    '无法安装 Windows 服务');
  RequireExec(ExpandConstant('{sys}\sc.exe'),
    'description {#ServiceName} "Applies centrally managed USB storage policy."',
    '无法设置 Windows 服务说明');
  RequireExec(ExpandConstant('{sys}\sc.exe'), 'start {#ServiceName}',
    'Windows 服务已安装，但启动失败');
end;

procedure StartTray;
var
  ResultCode: Integer;
begin
  if not Exec(ServiceExecutablePath, '--tray', '', SW_SHOWNORMAL, ewNoWait, ResultCode) then
    Log('Unable to start USB Control tray companion after installation.');
end;

procedure InitializeWizard;
var
  AdjacentConfig: String;
begin
  ConfigPage := CreateInputFilePage(wpSelectDir,
    '选择客户端注册配置',
    '请选择管理后台注册客户端后下载的 appsettings.json。',
    '安装程序会验证配置并将其权限限制为仅 SYSTEM 和管理员访问。');
  ConfigPage.Add('配置文件：', 'JSON 文件|*.json|所有文件|*.*', '.json');
  AdjacentConfig := ExpandConstant('{src}\appsettings.json');
  if FileExists(AdjacentConfig) then
    ConfigPage.Values[0] := AdjacentConfig;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  ErrorText: String;
begin
  Result := True;
  if CurPageID = ConfigPage.ID then
  begin
    if (GetSelectedConfigPath('') = '') and FileExists(ExistingConfigPath) then
      Exit;
    Result := ValidateConfigFile(GetSelectedConfigPath(''), ErrorText);
    if not Result then
      MsgBox(ErrorText, mbError, MB_OK);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ErrorText: String;
begin
  Result := '';
  if not EffectiveConfigIsValid(ErrorText) then
  begin
    Result := ErrorText;
    Exit;
  end;
  StopService;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    WriteTrayConfiguration;
    ProtectConfiguration;
    ProtectTrayConfiguration;
    InstallOrUpdateService;
    StartTray;
  end;
end;

function JsonStringValue(const Content, Name: String): String;
var
  Tail: String;
  KeyPosition, ColonPosition, QuotePosition, EndQuotePosition: Integer;
begin
  Result := '';
  KeyPosition := Pos('"' + Name + '"', Content);
  if KeyPosition = 0 then
    Exit;
  Tail := Copy(Content, KeyPosition + Length(Name) + 2, Length(Content));
  ColonPosition := Pos(':', Tail);
  if ColonPosition = 0 then
    Exit;
  Tail := Copy(Tail, ColonPosition + 1, Length(Tail));
  QuotePosition := Pos('"', Tail);
  if QuotePosition = 0 then
    Exit;
  Tail := Copy(Tail, QuotePosition + 1, Length(Tail));
  EndQuotePosition := Pos('"', Tail);
  if EndQuotePosition = 0 then
    Exit;
  Result := Copy(Tail, 1, EndQuotePosition - 1);
end;

procedure WriteTrayConfiguration;
var
  RawContent: AnsiString;
  Content, ServerUrl, ClientId, ClientName, RequestToken, TrayConfiguration: String;
begin
  if not LoadStringFromFile(ExistingConfigPath, RawContent) then
    RaiseException('Unable to read client configuration for tray setup');
  Content := RawContent;
  ServerUrl := JsonStringValue(Content, 'ServerUrl');
  ClientId := JsonStringValue(Content, 'ClientId');
  ClientName := JsonStringValue(Content, 'ClientName');
  RequestToken := JsonStringValue(Content, 'RequestToken');
  if (ServerUrl = '') or (ClientId = '') or (RequestToken = '') then
    RaiseException('appsettings.json is missing ServerUrl, ClientId, or RequestToken');
  ForceDirectories(ExtractFileDir(ExistingTrayConfigPath));
  TrayConfiguration := '{"ServerUrl":"' + ServerUrl + '","ClientId":"' + ClientId +
    '","ClientName":"' + ClientName + '","RequestToken":"' + RequestToken + '"}';
  if not SaveStringToFile(ExistingTrayConfigPath, TrayConfiguration, False) then
    RaiseException('Unable to write tray configuration');
end;

function CommandLineUninstallToken: String;
var
  Index: Integer;
  Argument, Prefix: String;
begin
  Result := '';
  Prefix := '/UNINSTALLTOKEN=';
  for Index := 1 to ParamCount do
  begin
    Argument := ParamStr(Index);
    if CompareText(Copy(Argument, 1, Length(Prefix)), Prefix) = 0 then
    begin
      Result := RemoveQuotes(Copy(Argument, Length(Prefix) + 1, Length(Argument)));
      Exit;
    end;
  end;
end;

function PromptForUninstallToken(var Token: String): Boolean;
var
  Form: TSetupForm;
  HeadingLabel, DetailLabel, TokenLabel: TNewStaticText;
  TokenEdit: TPasswordEdit;
  OKButton, CancelButton: TNewButton;
begin
  Result := False;
  Form := CreateCustomForm(ScaleX(440), ScaleY(205), True, True);
  try
    Form.ClientWidth := ScaleX(440);
    Form.ClientHeight := ScaleY(205);
    Form.Caption := 'USB Control Client 卸载授权';
    Form.BorderStyle := bsDialog;
    Form.BorderIcons := [biSystemMenu];
    Form.CenterOnShow := True;

    HeadingLabel := TNewStaticText.Create(Form);
    HeadingLabel.Parent := Form;
    HeadingLabel.Left := ScaleX(22);
    HeadingLabel.Top := ScaleY(20);
    HeadingLabel.Width := ScaleX(396);
    HeadingLabel.Caption := '需要管理员授权才能卸载';
    HeadingLabel.Font.Style := [fsBold];
    HeadingLabel.Font.Size := 11;

    DetailLabel := TNewStaticText.Create(Form);
    DetailLabel.Parent := Form;
    DetailLabel.Left := ScaleX(22);
    DetailLabel.Top := ScaleY(49);
    DetailLabel.Width := ScaleX(396);
    DetailLabel.Height := ScaleY(34);
    DetailLabel.AutoSize := False;
    DetailLabel.WordWrap := True;
    DetailLabel.Caption := '请在管理后台为此客户端生成一次性卸载授权码。授权码有效期为 10 分钟，且只能使用一次。';

    TokenLabel := TNewStaticText.Create(Form);
    TokenLabel.Parent := Form;
    TokenLabel.Left := ScaleX(22);
    TokenLabel.Top := ScaleY(96);
    TokenLabel.Caption := '一次性卸载授权码：';

    TokenEdit := TPasswordEdit.Create(Form);
    TokenEdit.Parent := Form;
    TokenEdit.Left := ScaleX(22);
    TokenEdit.Top := ScaleY(117);
    TokenEdit.Width := ScaleX(396);

    OKButton := TNewButton.Create(Form);
    OKButton.Parent := Form;
    OKButton.Left := ScaleX(250);
    OKButton.Top := ScaleY(163);
    OKButton.Width := ScaleX(80);
    OKButton.Caption := '验证并卸载';
    OKButton.Default := True;
    OKButton.ModalResult := mrOk;

    CancelButton := TNewButton.Create(Form);
    CancelButton.Parent := Form;
    CancelButton.Left := ScaleX(338);
    CancelButton.Top := ScaleY(163);
    CancelButton.Width := ScaleX(80);
    CancelButton.Caption := '取消';
    CancelButton.Cancel := True;
    CancelButton.ModalResult := mrCancel;

    Form.ActiveControl := TokenEdit;
    if Form.ShowModal = mrOk then
    begin
      Token := Trim(TokenEdit.Text);
      Result := Token <> '';
    end;
  finally
    Form.Free;
  end;
end;

function AuthorizeUninstall(const Token: String; var ErrorText: String): Boolean;
var
  RawContent: AnsiString;
  Content, ServerUrl, ClientId, ApiKey, Payload: String;
  Http: Variant;
  StatusCode: Integer;
begin
  Result := False;
  ErrorText := '卸载授权验证失败，请检查授权码后重试。';
  if not LoadStringFromFile(ExistingConfigPath, RawContent) then
  begin
    ErrorText := '无法读取客户端配置，不能验证卸载授权。';
    Exit;
  end;
  Content := RawContent;
  ServerUrl := JsonStringValue(Content, 'ServerUrl');
  ClientId := JsonStringValue(Content, 'ClientId');
  ApiKey := JsonStringValue(Content, 'ApiKey');
  if (ServerUrl = '') or (ClientId = '') or (ApiKey = '') then
  begin
    ErrorText := '客户端配置不完整，不能验证卸载授权。';
    Exit;
  end;
  while (Length(ServerUrl) > 0) and (ServerUrl[Length(ServerUrl)] = '/') do
    Delete(ServerUrl, Length(ServerUrl), 1);
  Payload := '{"clientId":"' + ClientId + '","apiKey":"' + ApiKey +
    '","token":"' + Token + '"}';
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(5000, 5000, 5000, 10000);
    Http.Open('POST', ServerUrl + '/api/client/uninstall/authorize', False);
    Http.SetRequestHeader('Content-Type', 'application/json');
    Http.Send(Payload);
    StatusCode := Http.Status;
    Result := StatusCode = 200;
    if Result then
    begin
      UninstallServerUrl := ServerUrl;
      UninstallClientId := ClientId;
      UninstallApiKey := ApiKey;
      UninstallToken := Token;
    end
    else
      Log('Uninstall authorization was rejected with HTTP status ' + IntToStr(StatusCode));
  except
    ErrorText := '无法连接管理服务器，卸载已取消。请检查网络连接后重试。';
    Log('Uninstall authorization request failed: ' + GetExceptionMessage);
  end;
end;

procedure ReportUninstallCompletion;
var
  Http: Variant;
  Payload: String;
begin
  if (UninstallServerUrl = '') or (UninstallClientId = '') or
     (UninstallApiKey = '') or (UninstallToken = '') then
    Exit;
  Payload := '{"clientId":"' + UninstallClientId + '","apiKey":"' + UninstallApiKey +
    '","token":"' + UninstallToken + '"}';
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(5000, 5000, 5000, 10000);
    Http.Open('POST', UninstallServerUrl + '/api/client/uninstall/complete', False);
    Http.SetRequestHeader('Content-Type', 'application/json');
    Http.Send(Payload);
    if Http.Status <> 200 then
      Log('Unable to remove client registration after uninstall. HTTP status: ' + IntToStr(Http.Status));
  except
    Log('Unable to notify server that client uninstall completed: ' + GetExceptionMessage);
  end;
end;

function InitializeUninstall: Boolean;
var
  Token, ErrorText: String;
begin
  Result := False;
  Token := CommandLineUninstallToken;
  if Token = '' then
  begin
    if UninstallSilent then
    begin
      Log('Silent uninstall requires /UNINSTALLTOKEN=<one-time-code>.');
      Exit;
    end;
    if not PromptForUninstallToken(Token) then
      Exit;
  end;
  Result := AuthorizeUninstall(Token, ErrorText);
  if not Result and not UninstallSilent then
    MsgBox(ErrorText, mbError, MB_OK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    Exec(ExpandConstant('{sys}\sc.exe'), 'stop {#ServiceName}', '', SW_HIDE,
      ewWaitUntilTerminated, ResultCode);
    Sleep(1500);
    Exec(ExpandConstant('{sys}\sc.exe'), 'delete {#ServiceName}', '', SW_HIDE,
      ewWaitUntilTerminated, ResultCode);
  end;
  if CurUninstallStep = usPostUninstall then
    ReportUninstallCompletion;
end;
