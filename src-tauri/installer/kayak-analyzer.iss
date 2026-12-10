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
VersionInfoVersion=0.1.0.0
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
