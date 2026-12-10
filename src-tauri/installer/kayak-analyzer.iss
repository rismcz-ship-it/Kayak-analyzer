; The Kayak Analyzer installer.
;
; This is Inno Setup, not Tauri's NSIS bundler. Inno can paint the whole wizard
; black — first-party dark style (6.6+), a page background colour and a styled
; title bar (6.7+) — while NSIS's MUI2 pages cannot be recoloured at all: its
; page surface and button strip are native dialog chrome, and MUI_BGCOLOR is
; consumed by the MUI2 include before installerHooks is reached.
;
; Build with `npm run installer` (which builds the app, then runs build.ps1).

#define AppName "Kayak Analyzer"
#define AppExe "kayak-analyzer.exe"
#define AppPublisher "Richard Malán"

; `npm run installer` passes the version from tauri.conf.json; the fallback only
; matters when iscc is run by hand.
#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif

; The file version is the four-part form of the same version. It is passed
; separately because Inno's VersionInfoVersion wants `1.2.3.4`, not `1.2.3` —
; a hardcoded literal here would drift the moment the app version moved.
#ifndef FileVersion
  #define FileVersion "0.1.0.0"
#endif

[Setup]
AppId={{8C4E4D5A-2F1B-4C63-9E0A-6B2D7A1F3C58}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppCopyright=© 2026 {#AppPublisher}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
; The branded page — it carries the only artwork, so it has to be shown.
DisableWelcomePage=no
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
SetupIconFile=..\icons\icon.ico
OutputDir=..\target\release\bundle\inno
OutputBaseFilename=Kayak Analyzer_{#AppVersion}_x64-setup
Compression=lzma2/max
SolidCompression=yes
; The look: dark style, black page background (this is what makes the body text
; sit on black rather than on a white panel), the same black behind the wizard
; image, and a styled title bar — otherwise Windows draws a light caption.
WizardStyle=modern dark includetitlebar hidebevels
WizardBackColor=#000000
WizardImageFile=wizard.png
WizardImageBackColor=#000000
WizardSmallImageFile=
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
VersionInfoVersion={#FileVersion}
VersionInfoCompany={#AppPublisher}
VersionInfoDescription={#AppName} Setup
VersionInfoCopyright=© 2026 {#AppPublisher}
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\target\release\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{group}\{cm:UninstallProgram,{#AppName}}"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\{#AppExe}"; Description: "Open {#AppName}"; Flags: nowait postinstall skipifsilent

[Messages]
; The welcome and finish copy, in the same voice as the app.
WelcomeLabel1={#AppName}
WelcomeLabel2=This installs the desktop app on this computer.%n%nIt runs on its own: no account, no other software, and nothing is uploaded.
FinishedHeadingLabel={#AppName} is installed
FinishedLabel=Load an STL hull and read its draft, trim, freeboard and stability. The app is in the Start menu.

[Code]
{ The Edge WebView2 runtime's client GUID — the same one Tauri's NSIS template
  used to detect the runtime.

  The uninstall key the old NSIS build wrote. Tauri's template named the key
  after the product rather than after a GUID, so it is a plain name. }
const
  WebView2ClientGuid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  LegacyUninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Kayak Analyzer';
  WebView2DownloadUrl = 'https://developer.microsoft.com/microsoft-edge/webview2/';

var
  LegacyUninstallCommand: String;

{ Is the Edge WebView2 runtime installed? Windows 11 ships it; Windows 10
  usually gets it through Edge, but not always. The app is a WebView2 host,
  so without the runtime it installs fine and then fails to start. }
function WebView2RuntimePresent(): Boolean;
var
  Version: String;
begin
  Result := False;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\' + WebView2ClientGuid, 'pv', Version) then
    Result := True
  else if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\' + WebView2ClientGuid, 'pv', Version) then
    Result := True
  else if RegQueryStringValue(HKCU, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\' + WebView2ClientGuid, 'pv', Version) then
    Result := True;
end;

{ Is the previous (NSIS) build of the app still installed? }
function LegacyInstallPresent(): Boolean;
begin
  Result := False;
  LegacyUninstallCommand := '';
  if RegQueryStringValue(HKCU, LegacyUninstallKey, 'UninstallString', LegacyUninstallCommand) then
    Result := True
  else if RegQueryStringValue(HKLM, LegacyUninstallKey, 'UninstallString', LegacyUninstallCommand) then
    Result := True;
end;

{ The uninstall registry value is the path to the old uninstaller, usually
  quoted. Exec wants the program on its own. }
function StripQuotes(const Value: String): String;
begin
  Result := Value;
  if (Length(Result) > 1) and (Result[1] = '"') and (Result[Length(Result)] = '"') then
    Result := Copy(Result, 2, Length(Result) - 2);
end;

procedure InitializeWizard();
var
  ResultCode: Integer;
  Uninstaller: String;
begin
  { An old copy of the app would sit next to this one: the NSIS build used its
    own uninstall key, so this installer cannot see it or replace it. Offer to
    remove it before installing. A silent install has nobody to ask, so it
    removes the old copy outright. }
  if LegacyInstallPresent then
  begin
    Uninstaller := StripQuotes(LegacyUninstallCommand);

    if WizardSilent or
       (MsgBox('An older version of Kayak Analyzer is still installed on this computer.' + #13#10 + #13#10 +
         'Installing this version now would leave both copies here. Remove the old one first?' + #13#10 + #13#10 +
         'Yes — remove it and continue' + #13#10 +
         'No — install this version anyway',
         mbConfirmation, MB_YESNO) = IDYES) then
    begin
      if Exec(Uninstaller, '/S', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0) then
        Log('Removed the previous version with ' + Uninstaller)
      else if not WizardSilent then
      begin
        if LegacyInstallPresent then
          MsgBox('The old version could not be removed automatically (code ' + IntToStr(ResultCode) + ').' + #13#10 + #13#10 +
            'Remove it in Settings → Apps → Installed apps, then run this installer again.',
            mbError, MB_OK);
      end;
    end;
  end;

  { The app cannot start without the WebView2 runtime. Say so plainly rather
    than letting it fail later with no explanation. }
  if not WebView2RuntimePresent then
    MsgBox('The Microsoft Edge WebView2 runtime was not found on this computer.' + #13#10 + #13#10 +
      'Kayak Analyzer needs it to run. Windows 11 includes it; on Windows 10 it is usually' + #13#10 +
      'installed already, but if not, install it from:' + #13#10 + #13#10 +
      WebView2DownloadUrl + #13#10 + #13#10 +
      'You can install Kayak Analyzer now and install the runtime afterwards.',
      mbError, MB_OK);

end;
