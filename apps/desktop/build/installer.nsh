# What OpenFilm adds to electron-builder's Windows installer and uninstaller (nsis.include in scripts/release.mjs).
#
# The folder OpenFilm is installed in can hold more than OpenFilm: people pick it themselves, and some keep projects,
# media or other files in it. So installing, updating and uninstalling remove OpenFilm's own program files and nothing
# else. They never ask anyone to move a file first and never stop because of what else is in the folder.
#
# An installation, an update above all, never leaves OpenFilm without a version that opens (customInstallFiles, in
# place of electron-builder's removal of the old version before it unpacks the new one; the hook is
# patches/app-builder-lib@26.15.3.patch), in three steps:
# 1. The new version is unpacked next to the installed one, on the same drive (.openfilm-update), after a check that
#    the drive has room for it, and checked against the count of files its package was built with. Until then nothing
#    installed is touched: a full disk, a security program that holds back a file, a power cut leave it as it was.
# 2. The installed version's program files are renamed aside (.openfilm-previous) and the new ones renamed into place:
#    renames on one drive, which take moments, not a copy of hundreds of megabytes through the system drive.
# 3. Only then is the old version deleted. A rename that fails puts back what had moved, and an installation cut short
#    in between is put back by the next one before it starts. A failed update opens the version still installed again
#    when it was asked to open the new one, and says why in the app's logs\install.log (and in a message when run with
#    a window).
#
# - The uninstaller deletes the program files named below (customRemoveFiles), where electron-builder's own deletes
#   the whole folder.
# - An installation into another folder than the registered one runs, once the new version is in place, this version's
#   uninstaller on that folder: OpenFilm 0.4.0 and earlier registered one that deletes the whole folder, and 0.4.1 one
#   that stops when the folder holds anything else.

# Beside the program files, in the installation folder, while an installation runs (step 1 and step 2 above).
!define OPENFILM_STAGE ".openfilm-update"
!define OPENFILM_PREVIOUS ".openfilm-previous"
# In .openfilm-previous once the new version is in place: what is left there is only to be deleted.
!define OPENFILM_REPLACED "replaced"
# The count of files of the package, written when it is built (scripts/installer-files.mjs writePackageRecord).
!define OPENFILM_PACKAGE_RECORD "resources\package-files.txt"
!define OPENFILM_BUILD_DIR "${__FILEDIR__}"

# OpenFilm's program files, by their path in the installation folder. A name stays here after a version stops shipping
# it: this uninstaller removes the versions before it too. scripts/release.mjs fails when a package has a file that
# neither list covers.
!macro OpenFilmProgramFiles DO
  !insertmacro ${DO} "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ${DO} "chrome_100_percent.pak"
  !insertmacro ${DO} "chrome_200_percent.pak"
  !insertmacro ${DO} "d3dcompiler_47.dll"
  !insertmacro ${DO} "dxcompiler.dll"
  !insertmacro ${DO} "dxil.dll"
  !insertmacro ${DO} "electron_wer.dll"
  !insertmacro ${DO} "ffmpeg.dll"
  !insertmacro ${DO} "icudtl.dat"
  !insertmacro ${DO} "libEGL.dll"
  !insertmacro ${DO} "libGLESv2.dll"
  !insertmacro ${DO} "LICENSE.electron.txt"
  !insertmacro ${DO} "LICENSES.chromium.html"
  !insertmacro ${DO} "resources.pak"
  !insertmacro ${DO} "snapshot_blob.bin"
  !insertmacro ${DO} "v8_context_snapshot.bin"
  !insertmacro ${DO} "vk_swiftshader.dll"
  !insertmacro ${DO} "vk_swiftshader_icd.json"
  !insertmacro ${DO} "vulkan-1.dll"
  !insertmacro ${DO} "resources\app.asar"
  !insertmacro ${DO} "resources\app-update.yml"
  !insertmacro ${DO} "resources\elevate.exe"
  !insertmacro ${DO} "resources\package-files.txt"
!macroend

# Folders that hold program files only: removed with everything in them. Every other folder (the installation folder,
# resources, resources\runtime) is removed only once it is empty.
!macro OpenFilmProgramFolders DO
  !insertmacro ${DO} "locales"
  !insertmacro ${DO} "resources\app.asar.unpacked"
  !insertmacro ${DO} "resources\licenses"
  !insertmacro ${DO} "resources\runtime\ffmpeg"
  !insertmacro ${DO} "resources\runtime\ms-playwright"
  !insertmacro ${DO} "resources\runtime\node"
!macroend

# "1" for a folder of its own, "0" for anything else: no folder there, a file, or a link to a folder kept somewhere
# else (a junction), whose contents are not this installation's to delete.
!macro OpenFilmIsOwnFolderBody
  Exch $0
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r0'
  # FILE_ATTRIBUTE_DIRECTORY without FILE_ATTRIBUTE_REPARSE_POINT; no file at all reads as every bit set
  IntOp $0 $0 & 0x410
  ${If} $0 = 0x10
    StrCpy $0 1
  ${Else}
    StrCpy $0 0
  ${EndIf}
  Exch $0
!macroend

!ifdef BUILD_UNINSTALLER
  # Moves a program file out of the way, as electron-builder does for a whole folder before an update: a file that
  # is still in use stops the update here ($R0 names it), before anything is deleted.
  !macro OpenFilmSetAsideFile NAME
    ${If} $R0 == 0
    ${AndIf} ${FileExists} "$INSTDIR\${NAME}"
      ClearErrors
      Rename "$INSTDIR\${NAME}" "$PLUGINSDIR\old-install\${NAME}"
      ${If} ${Errors}
        StrCpy $R0 "$INSTDIR\${NAME}"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro OpenFilmSetAsideFolder NAME
    ${If} $R0 == 0
      Push "$INSTDIR\${NAME}"
      Call un.OpenFilmIsOwnFolder
      Pop $R1
      ${If} $R1 == 1
        CreateDirectory "$PLUGINSDIR\old-install\${NAME}"
        Push "\${NAME}"
        Call un.atomicRMDir
        Pop $R0
      ${EndIf}
    ${EndIf}
  !macroend

  !macro OpenFilmDeleteFile NAME
    Delete "$INSTDIR\${NAME}"
  !macroend

  !macro OpenFilmDeleteFolder NAME
    Push "$INSTDIR\${NAME}"
    Call un.OpenFilmIsOwnFolder
    Pop $R1
    ${If} $R1 == 1
      RMDir /r "$INSTDIR\${NAME}"
    ${EndIf}
  !macroend

  # Removes a folder OpenFilm shares with whatever else was put in it, once nothing is left there.
  !macro OpenFilmDeleteFolderIfEmpty PATH
    Push "${PATH}"
    Call un.OpenFilmIsOwnFolder
    Pop $R1
    ${If} $R1 == 1
      RMDir "${PATH}"
    ${EndIf}
  !macroend

  # In place of electron-builder's `RMDir /r $INSTDIR`. An update by this version's installer never runs it on the
  # folder it installs into (customInstallFiles); `isUpdated` is another folder's installation, or an older installer.
  !macro customRemoveFiles
    InitPluginsDir
    ${If} ${isUpdated}
      StrCpy $R0 0
      CreateDirectory "$PLUGINSDIR\old-install\resources"
      !insertmacro OpenFilmProgramFiles OpenFilmSetAsideFile
      !insertmacro OpenFilmProgramFolders OpenFilmSetAsideFolder
      ${If} $R0 != 0
        DetailPrint "File is busy, aborting: $R0"
        Push ""
        Call un.restoreFiles
        Pop $R0
        Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
      ${EndIf}
    ${EndIf}

    # $INSTDIR is the current folder until here, and Windows keeps the current folder.
    SetOutPath $TEMP
    !insertmacro OpenFilmProgramFiles OpenFilmDeleteFile
    !insertmacro OpenFilmProgramFolders OpenFilmDeleteFolder
    # what an installation cut short left
    !insertmacro OpenFilmDeleteFolder "${OPENFILM_STAGE}"
    !insertmacro OpenFilmDeleteFolder "${OPENFILM_PREVIOUS}"
    Delete "$INSTDIR\uninstallerIcon.ico"
    Delete "$INSTDIR\${UNINSTALL_FILENAME}"
    !insertmacro OpenFilmDeleteFolderIfEmpty "$INSTDIR\resources\runtime"
    !insertmacro OpenFilmDeleteFolderIfEmpty "$INSTDIR\resources"
    # An update installs into the same folder next: it stays as it is, a link to another disk included.
    ${IfNot} ${isUpdated}
      !insertmacro OpenFilmDeleteFolderIfEmpty "$INSTDIR"
    ${EndIf}
    ClearErrors
  !macroend
!endif

!ifndef BUILD_UNINSTALLER
  !ifdef APP_PACKAGE_URL
    !error "installer.nsh unpacks the package the installer holds: a web installer's download is not handled"
  !endif
  !ifdef APP_BUILD_DIR
    !error "installer.nsh unpacks the package the installer holds: electron-builder's own compression is not handled"
  !endif

  Var OpenFilmStage
  Var OpenFilmPrevious
  # "" while all goes well, else what stopped the installation: space | folder | unpack | busy
  Var OpenFilmFailure
  # what the failure names: kilobytes needed (space), a folder or file (folder, busy), the files unpacked (unpack)
  Var OpenFilmDetail
  # space: the kilobytes free
  Var OpenFilmDetail2
  # a program file of the version set aside that could not be put back, else ""
  Var OpenFilmStuck
  # what the message of a failure says (i18n/installer.nsh)
  Var OpenFilmWords

  !include /CHARSET=UTF8 "${OPENFILM_BUILD_DIR}\i18n\installer.nsh"

  # What OpenFilm cannot start without: the `openfilm` package, which the archive leaves out of app.asar
  # (scripts/node-programs.mjs), and the app's own Node. Checked in the unpacked package beside the count of its files.
  !macro OpenFilmNeededFiles DO
    !insertmacro ${DO} "${APP_EXECUTABLE_FILENAME}"
    !insertmacro ${DO} "resources\app.asar"
    !insertmacro ${DO} "resources\app.asar.unpacked\node_modules\openfilm\package.json"
    !insertmacro ${DO} "resources\runtime\node\node.exe"
  !macroend

  !macro OpenFilmFindMissing NAME
    ${If} $OpenFilmFailure == ""
    ${AndIfNot} ${FileExists} "$OpenFilmStage\app\${NAME}"
      StrCpy $OpenFilmFailure "unpack"
      StrCpy $OpenFilmDetail "${NAME}"
    ${EndIf}
  !macroend

  !macro OpenFilmSetAsideEntry NAME
    Push "${NAME}"
    Call OpenFilmSetAside
  !macroend

  !macro OpenFilmMoveInEntry NAME
    Push "${NAME}"
    Call OpenFilmMoveIn
  !macroend

  !macro OpenFilmMoveBackEntry NAME
    Push "${NAME}"
    Call OpenFilmMoveBack
  !macroend

  !macro OpenFilmRestoreEntry NAME
    Push "${NAME}"
    Call OpenFilmRestoreOne
  !macroend

  # What electron-builder does when the uninstaller of the installation in another folder fails, in place of stopping:
  # this installation is in place by then, and the other folder stays as it was.
  !macro customUnInstallCheck
    ${If} ${Errors}
    ${OrIf} $R0 != 0
      Push "the installation in the other folder stays: its uninstaller did not finish ($R0)"
      Call OpenFilmLogLine
    ${EndIf}
    ClearErrors
  !macroend

  !macro customUnInstallCheckCurrentUser
    !insertmacro customUnInstallCheck
  !macroend

  # Puts the version an installation replaces in its place: electron-builder's install section runs it where its own
  # would uninstall the previous version and unpack this one (installSection.nsh, as patched).
  !macro customInstallFiles
    Call OpenFilmInstallFiles
  !macroend

  # A version registered for ROOT in another folder (the person chose a new one): this version's uninstaller goes in
  # place of the one it registered and runs there, as electron-builder runs it, once this installation is in place.
  # When that uninstaller cannot be put there, the other folder stays as it is.
  !macro OpenFilmRemoveOtherInstallation ROOT NAME
    ReadRegStr $1 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $2 ${ROOT} "${UNINSTALL_REGISTRY_KEY}" UninstallString
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${If} $2 == ""
        ReadRegStr $2 ${ROOT} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      ${EndIf}
    !endif
    ${If} $1 == ""
    ${AndIf} $2 != ""
      Push $2
      Call GetInQuotes
      Call GetFileParent
      Pop $1
    ${EndIf}
    # this installation's folder, however its name is written (a short name, a link): .openfilm-previous is in it now
    ${If} $1 != ""
    ${AndIf} ${FileExists} "$1\*.*"
    ${AndIfNot} ${FileExists} "$1\${OPENFILM_PREVIOUS}\*.*"
      Push "removing the installation in $1"
      Call OpenFilmLogLine
      Push $2
      Call OpenFilmReplaceUninstaller
      Pop $3
      ${If} $3 == 1
        Push "${NAME}"
        Call uninstallOldVersion
        # each leaves the root key it was given on the stack
        Pop $3
        Push "${NAME}"
        Call handleUninstallResult
        Pop $3
        ClearErrors
      ${EndIf}
    ${EndIf}
  !macroend
!endif

# electron-builder's finish page, except after an update: the app opens again as soon as the new version is in place,
# with nothing to click (the update the app starts shows the installer's progress, then this).
# An update keeps the installation it updates as it was installed, for this user or for everyone, and does not ask
# again (electron-builder's page for it has no skip of its own when updating).
!macro customInstallMode
  ${If} ${isUpdated}
    ${If} $hasPerMachineInstallation == "1"
    ${AndIf} $hasPerUserInstallation != "1"
      StrCpy $isForceMachineInstall "1"
    ${Else}
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customFinishPage
  Function OpenFilmStartApp
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function OpenFilmSkipFinishAfterUpdate
    ${If} ${isUpdated}
      Call OpenFilmStartApp
      Abort
    ${EndIf}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE OpenFilmSkipFinishAfterUpdate
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "OpenFilmStartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    Function un.OpenFilmIsOwnFolder
      !insertmacro OpenFilmIsOwnFolderBody
    FunctionEnd
  !else
    Function OpenFilmIsOwnFolder
      !insertmacro OpenFilmIsOwnFolderBody
    FunctionEnd

    !insertmacro OpenFilmFailureWordsFunction

    # Appends the line on the stack to logs\install.log in OpenFilm's data folder (UTF-16), after the time and this
    # version. A log past 256 KB starts again.
    Function OpenFilmLogLine
      Exch $0
      Push $1
      Push $2
      Push $3
      Push $4
      Push $5
      Push $6
      Push $7
      Push $8
      ${If} $installMode == "all"
        SetShellVarContext current
      ${EndIf}
      CreateDirectory "$APPDATA\${PRODUCT_NAME}\logs"
      StrCpy $1 "$APPDATA\${PRODUCT_NAME}\logs\install.log"
      ${If} $installMode == "all"
        SetShellVarContext all
      ${EndIf}
      ClearErrors
      FileOpen $2 $1 a
      ${IfNot} ${Errors}
        FileSeek $2 0 END $3
        ${If} $3 > 262144
          FileClose $2
          FileOpen $2 $1 w
          StrCpy $3 0
        ${EndIf}
        ${If} $3 = 0
          FileWriteWord $2 0xFEFF
        ${EndIf}
        ${GetTime} "" "L" $3 $4 $5 $6 $7 $8 $1
        # GetTime gives every part two digits but the hour (0.5.4 wrote 9:05:00 before ten in the morning)
        ${If} $7 < 10
          StrCpy $7 "0$7"
        ${EndIf}
        FileWriteUTF16LE $2 "$5-$4-$3 $7:$8:$1  ${VERSION}  $0$\r$\n"
        FileClose $2
      ${EndIf}
      ClearErrors
      Pop $8
      Pop $7
      Pop $6
      Pop $5
      Pop $4
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    # Kilobytes as gigabytes to a tenth: 1887436 → "1.8".
    Function OpenFilmGigabytes
      Exch $0
      Push $1
      System::Int64Op $0 * 10
      Pop $0
      System::Int64Op $0 / 1048576
      Pop $0
      System::Int64Op $0 % 10
      Pop $1
      System::Int64Op $0 / 10
      Pop $0
      StrCpy $0 "$0.$1"
      Pop $1
      Exch $0
    FunctionEnd

    # Renames the path below the top of the stack to the path on top, which must not exist yet, on the same drive. A
    # file a virus scanner is reading lets go of it within moments: tried for five seconds. Leaves "0" when it moved.
    Function OpenFilmMove
      Exch $1
      Exch
      Exch $0
      Push $2
      ${GetParent} $1 $2
      CreateDirectory $2
      StrCpy $2 0
      ${Do}
        ClearErrors
        Rename $0 $1
        ${IfNot} ${Errors}
          StrCpy $2 "moved"
          ${ExitDo}
        ${EndIf}
        IntOp $2 $2 + 1
        ${If} $2 >= 20
          ${ExitDo}
        ${EndIf}
        Sleep 250
      ${Loop}
      ${If} $2 == "moved"
        StrCpy $0 0
      ${Else}
        StrCpy $0 1
      ${EndIf}
      ClearErrors
      Pop $2
      Exch
      Pop $1
      Exch $0
    FunctionEnd

    # Deletes the path on the stack: a file, or a folder of its own with all in it (a link only as a link).
    Function OpenFilmRemove
      Exch $0
      Push $1
      Push $0
      Call OpenFilmIsOwnFolder
      Pop $1
      ${If} $1 == 1
        RMDir /r $0
      ${ElseIf} ${FileExists} "$0\*.*"
        RMDir $0
      ${Else}
        Delete $0
      ${EndIf}
      ClearErrors
      Pop $1
      Pop $0
    FunctionEnd

    # The installed program file or folder named on the stack, renamed into .openfilm-previous.
    Function OpenFilmSetAside
      Exch $0
      Push $1
      ${If} $OpenFilmFailure == ""
      ${AndIf} ${FileExists} "$INSTDIR\$0"
        Push "$INSTDIR\$0"
        Push "$OpenFilmPrevious\$0"
        Call OpenFilmMove
        Pop $1
        ${If} $1 != 0
          StrCpy $OpenFilmFailure "busy"
          StrCpy $OpenFilmDetail "$INSTDIR\$0"
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    FunctionEnd

    # The new version's program file or folder named on the stack, renamed from the unpacked package into its place.
    Function OpenFilmMoveIn
      Exch $0
      Push $1
      ${If} $OpenFilmFailure == ""
      ${AndIf} ${FileExists} "$OpenFilmStage\app\$0"
        Push "$OpenFilmStage\app\$0"
        Push "$INSTDIR\$0"
        Call OpenFilmMove
        Pop $1
        ${If} $1 != 0
          StrCpy $OpenFilmFailure "busy"
          StrCpy $OpenFilmDetail "$INSTDIR\$0"
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    FunctionEnd

    # After a rename into place failed: what had moved in goes back to the unpacked package. Every program file of the
    # installed version is in .openfilm-previous by then, so what is in its place came from the package.
    Function OpenFilmMoveBack
      Exch $0
      Push $1
      ${If} ${FileExists} "$INSTDIR\$0"
        Push "$INSTDIR\$0"
        Push "$OpenFilmStage\app\$0"
        Call OpenFilmMove
        Pop $1
        ${If} $1 != 0
          Push "$INSTDIR\$0"
          Call OpenFilmRemove
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    FunctionEnd

    # The program file or folder named on the stack, back from .openfilm-previous, in place of whatever is there now.
    Function OpenFilmRestoreOne
      Exch $0
      Push $1
      ${If} ${FileExists} "$OpenFilmPrevious\$0"
        ${If} ${FileExists} "$INSTDIR\$0"
          Push "$INSTDIR\$0"
          Call OpenFilmRemove
        ${EndIf}
        Push "$OpenFilmPrevious\$0"
        Push "$INSTDIR\$0"
        Call OpenFilmMove
        Pop $1
        ${If} $1 != 0
        ${AndIf} $OpenFilmStuck == ""
          StrCpy $OpenFilmStuck "$OpenFilmPrevious\$0"
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    FunctionEnd

    # The version set aside in .openfilm-previous, back in place; the folder goes once it is empty. $OpenFilmStuck
    # names what could not come back.
    Function OpenFilmRestore
      SetOutPath $PLUGINSDIR
      !insertmacro OpenFilmProgramFiles OpenFilmRestoreEntry
      !insertmacro OpenFilmProgramFolders OpenFilmRestoreEntry
      !insertmacro OpenFilmRestoreEntry "${UNINSTALL_FILENAME}"
      !insertmacro OpenFilmRestoreEntry "uninstallerIcon.ico"
      RMDir "$OpenFilmPrevious\resources\runtime"
      RMDir "$OpenFilmPrevious\resources"
      RMDir "$OpenFilmPrevious"
      ClearErrors
      ${If} $OpenFilmStuck == ""
        Push "put back the version that was installed"
      ${Else}
        Push "could not put back $OpenFilmStuck"
      ${EndIf}
      Call OpenFilmLogLine
    FunctionEnd

    # Free kilobytes on the drive of the folder on the stack (as this user may use them), or "" when not known.
    Function OpenFilmFreeKilobytes
      Exch $0
      Push $1
      Push $2
      StrCpy $0 "$0\"
      System::Call 'kernel32::GetDiskFreeSpaceExW(w r0, *l .r1, *l, *l) i .r2'
      ${If} $2 <> 0
        System::Int64Op $1 / 1024
        Pop $0
      ${Else}
        StrCpy $0 ""
      ${EndIf}
      Pop $2
      Pop $1
      Exch $0
    FunctionEnd

    # Step 1: the package for this computer, unpacked into .openfilm-update\app and checked.
    Function OpenFilmUnpack
      Push $0
      Push $1
      Push $2
      Push $3
      Push $4
      Push $OpenFilmStage
      Call OpenFilmRemove
      ClearErrors
      CreateDirectory "$OpenFilmStage\app"
      ${If} ${Errors}
        StrCpy $OpenFilmFailure "folder"
        StrCpy $OpenFilmDetail "$INSTDIR"
      ${EndIf}
      SetFileAttributes "$OpenFilmStage" HIDDEN
      ClearErrors

      # the package for this chip, as electron-builder picks it (extractAppPackage.nsh identify_package), and the
      # kilobytes it unpacks to
      StrCpy $0 ""
      StrCpy $1 0
      !ifdef APP_32
        StrCpy $0 "32"
        StrCpy $1 ${APP_32_UNPACKED_SIZE}
      !endif
      !ifdef APP_64
        ${If} ${RunningX64}
        ${OrIf} ${IsNativeARM64}
          StrCpy $0 "64"
          StrCpy $1 ${APP_64_UNPACKED_SIZE}
        ${EndIf}
      !endif
      !ifdef APP_ARM64
        ${If} ${IsNativeARM64}
          StrCpy $0 "ARM64"
          StrCpy $1 ${APP_ARM64_UNPACKED_SIZE}
        ${EndIf}
      !endif

      # room for the package and what it unpacks to, which is never less (plus 100 MB), on the installation's drive
      ${If} $OpenFilmFailure == ""
        IntOp $2 $1 * 2
        IntOp $2 $2 + 102400
        Push $INSTDIR
        Call OpenFilmFreeKilobytes
        Pop $3
        ${If} $3 != ""
          System::Int64Op $3 < $2
          Pop $4
          ${If} $4 = 1
            StrCpy $OpenFilmFailure "space"
            Push $2
            Call OpenFilmGigabytes
            Pop $OpenFilmDetail
            Push $3
            Call OpenFilmGigabytes
            Pop $OpenFilmDetail2
          ${EndIf}
        ${EndIf}
      ${EndIf}

      ${If} $OpenFilmFailure == ""
        Push "unpacking into $OpenFilmStage"
        Call OpenFilmLogLine
        SetOutPath $OpenFilmStage
        !ifdef COMPRESS
          SetCompress off
        !endif
        ${If} $0 == "ARM64"
          !ifdef APP_ARM64
            File "/oname=$OpenFilmStage\app.7z" "${APP_ARM64}"
          !endif
        ${ElseIf} $0 == "64"
          !ifdef APP_64
            File "/oname=$OpenFilmStage\app.7z" "${APP_64}"
          !endif
        ${Else}
          !ifdef APP_32
            File "/oname=$OpenFilmStage\app.7z" "${APP_32}"
          !endif
        ${EndIf}
        !ifdef COMPRESS
          SetCompress "${COMPRESS}"
        !endif
        # Nsis7z 19.00 leaves out, without an error, a file packed in a method 7-Zip 19.00 did not have (the count below
        # finds it); scripts/release.mjs packs in none (installer-files.mjs INSTALLER_7Z_METHODS)
        SetOutPath "$OpenFilmStage\app"
        Nsis7z::Extract "$OpenFilmStage\app.7z"
        SetOutPath $PLUGINSDIR
        Delete "$OpenFilmStage\app.7z"
        ClearErrors

        # every file the package was built with (electron-builder adds its updater's helper and feed after it counts)
        StrCpy $2 ""
        FileOpen $3 "$OpenFilmStage\app\${OPENFILM_PACKAGE_RECORD}" r
        ${IfNot} ${Errors}
          FileRead $3 $2
          FileClose $3
        ${EndIf}
        ClearErrors
        IntOp $2 $2 + 0
        ${GetSize} "$OpenFilmStage\app" "/G=1" $1 $3 $4
        ${If} ${FileExists} "$OpenFilmStage\app\resources\elevate.exe"
          IntOp $3 $3 - 1
        ${EndIf}
        ${If} ${FileExists} "$OpenFilmStage\app\resources\app-update.yml"
          IntOp $3 $3 - 1
        ${EndIf}
        ${If} $2 = 0
          StrCpy $OpenFilmFailure "unpack"
          StrCpy $OpenFilmDetail "${OPENFILM_PACKAGE_RECORD}"
        ${ElseIf} $3 <> $2
          StrCpy $OpenFilmFailure "unpack"
          StrCpy $OpenFilmDetail "$3/$2"
        ${EndIf}
        !insertmacro OpenFilmNeededFiles OpenFilmFindMissing
      ${EndIf}
      Pop $4
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    # Step 2: the installed version's program files aside, the new ones in their place; on a failure, all back.
    Function OpenFilmSwap
      SetOutPath $PLUGINSDIR
      CreateDirectory $OpenFilmPrevious
      SetFileAttributes $OpenFilmPrevious HIDDEN
      !insertmacro OpenFilmProgramFiles OpenFilmSetAsideEntry
      !insertmacro OpenFilmProgramFolders OpenFilmSetAsideEntry
      !insertmacro OpenFilmSetAsideEntry "${UNINSTALL_FILENAME}"
      !insertmacro OpenFilmSetAsideEntry "uninstallerIcon.ico"
      ${If} $OpenFilmFailure == ""
        !insertmacro OpenFilmProgramFiles OpenFilmMoveInEntry
        !insertmacro OpenFilmProgramFolders OpenFilmMoveInEntry
        ${If} $OpenFilmFailure != ""
          !insertmacro OpenFilmProgramFiles OpenFilmMoveBackEntry
          !insertmacro OpenFilmProgramFolders OpenFilmMoveBackEntry
        ${EndIf}
      ${EndIf}
      ${If} $OpenFilmFailure != ""
        Push "could not rename $OpenFilmDetail"
        Call OpenFilmLogLine
        Call OpenFilmRestore
      ${EndIf}
    FunctionEnd

    # An update the app started to open its new version opens the version still installed instead.
    Function OpenFilmOpenInstalled
      Push $0
      ${If} ${isUpdated}
      ${AndIf} ${isForceRun}
      ${AndIf} ${FileExists} "$appExe"
        ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" ""
      ${EndIf}
      Pop $0
    FunctionEnd

    # Nothing installed changed (or all of it was put back): said in the log, and in a message when run with a window.
    Function OpenFilmFail
      Push $OpenFilmStage
      Call OpenFilmRemove
      Push "result failed $OpenFilmFailure $OpenFilmDetail $OpenFilmDetail2"
      Call OpenFilmLogLine
      Call OpenFilmFailureWords
      MessageBox MB_OK|MB_ICONEXCLAMATION "$OpenFilmWords" /SD IDOK
      Call OpenFilmOpenInstalled
      SetErrorLevel 2
      Quit
    FunctionEnd

    Function OpenFilmInstallFiles
      Push $0
      Push $1
      Push $2
      Push $3
      StrCpy $OpenFilmStage "$INSTDIR\${OPENFILM_STAGE}"
      StrCpy $OpenFilmPrevious "$INSTDIR\${OPENFILM_PREVIOUS}"
      StrCpy $OpenFilmFailure ""
      StrCpy $OpenFilmDetail ""
      StrCpy $OpenFilmDetail2 ""
      StrCpy $OpenFilmStuck ""
      ${If} ${isUpdated}
        Push "update into $INSTDIR"
      ${Else}
        Push "install into $INSTDIR"
      ${EndIf}
      Call OpenFilmLogLine

      # what an installation cut short left: the old version still being deleted, or set aside and not yet replaced
      ${If} ${FileExists} "$OpenFilmPrevious\${OPENFILM_REPLACED}"
        Push $OpenFilmPrevious
        Call OpenFilmRemove
      ${ElseIf} ${FileExists} "$OpenFilmPrevious\*.*"
        Push "an earlier installation stopped halfway"
        Call OpenFilmLogLine
        Call OpenFilmRestore
        ${If} $OpenFilmStuck != ""
          StrCpy $OpenFilmFailure "busy"
          StrCpy $OpenFilmDetail $OpenFilmStuck
        ${EndIf}
      ${EndIf}

      ${If} $OpenFilmFailure == ""
        Call OpenFilmUnpack
      ${EndIf}
      ${If} $OpenFilmFailure == ""
        Call OpenFilmSwap
      ${EndIf}
      ${If} $OpenFilmFailure != ""
        Call OpenFilmFail
      ${EndIf}

      # the rest of electron-builder's installApplicationFiles: the uninstaller and its icon, and the installer kept
      # for the next update to download only what changed
      SetOutPath $INSTDIR
      !ifdef UNINSTALLER_ICON
        File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
      !endif
      File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
      !ifdef APP_INSTALLER_STORE_FILE
        ${If} $installMode == "all"
          SetShellVarContext current
        ${EndIf}
        ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
        CreateDirectory $0
        CopyFiles /SILENT "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
        ${If} $installMode == "all"
          SetShellVarContext all
        ${EndIf}
        ClearErrors
      !endif

      !insertmacro OpenFilmRemoveOtherInstallation SHELL_CONTEXT "SHELL_CONTEXT"
      ${If} $installMode == "all"
        !insertmacro OpenFilmRemoveOtherInstallation HKCU "HKEY_CURRENT_USER"
      ${EndIf}

      # Step 3: the version replaced goes. Marked first: an installation cut short while it is deleted only finishes
      # deleting it, and never puts back what is left of it.
      ClearErrors
      FileOpen $0 "$OpenFilmPrevious\${OPENFILM_REPLACED}" w
      ${IfNot} ${Errors}
        FileWrite $0 "${VERSION}"
        FileClose $0
      ${EndIf}
      Push $OpenFilmPrevious
      Call OpenFilmRemove
      Push $OpenFilmStage
      Call OpenFilmRemove
      SetOutPath $INSTDIR
      Push "result ok"
      Call OpenFilmLogLine
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    # An installation that stopped on an error after it began (a file the installer could not write): the version set
    # aside goes back, unless it was already replaced.
    Function .onInstFailed
      ${If} $OpenFilmPrevious != ""
        ${IfNot} ${FileExists} "$OpenFilmPrevious\${OPENFILM_REPLACED}"
        ${AndIf} ${FileExists} "$OpenFilmPrevious\*.*"
          Call OpenFilmRestore
        ${EndIf}
        Push $OpenFilmStage
        Call OpenFilmRemove
        Push "result failed stopped"
        Call OpenFilmLogLine
        Call OpenFilmOpenInstalled
      ${EndIf}
    FunctionEnd

    # Puts this version's uninstaller where the registered UninstallString (on the stack) says the previous one is.
    # Leaves "1" on the stack when that uninstaller is now this one, and "0" when what was registered is still there
    # or nothing is.
    SetOverwrite try
    Function OpenFilmReplaceUninstaller
      Exch $0
      Push $1
      Push $2
      Push $0
      Call GetInQuotes
      Pop $0
      StrCpy $1 0
      ${If} $0 != ""
      ${AndIf} ${FileExists} "$0"
        # only a file with the uninstaller's own name is ever deleted or written
        StrLen $2 "\${UNINSTALL_FILENAME}"
        StrCpy $2 $0 "" -$2
        ${If} $2 == "\${UNINSTALL_FILENAME}"
          StrCpy $2 0
          ${Do}
            Delete "$0"
            ${IfNot} ${FileExists} "$0"
              File "/oname=$0" "${UNINSTALLER_OUT_FILE}"
              StrCpy $1 1
              ${ExitDo}
            ${EndIf}
            IntOp $2 $2 + 1
            ${If} $2 > 2
              ${ExitDo}
            ${EndIf}
            # a virus scanner reading the file lets go of it within moments
            Sleep 300
          ${Loop}
        ${EndIf}
      ${EndIf}
      ClearErrors
      StrCpy $0 $1
      Pop $2
      Pop $1
      Exch $0
    FunctionEnd
    SetOverwrite lastused
  !endif
!macroend
