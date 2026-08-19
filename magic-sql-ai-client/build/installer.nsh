; ============================================================================
; MagicDB Studio — 自定义 NSIS include
; 通过 package.json 的 build.nsis.include 注入 Electron Builder 24.13.3 生成脚本
;
; 实施依据：docs/windows-installer-final-implementation-spec-2026-07-21.md (v3)
;
; 本期（阶段一）已实现：
;   - customInstallMode：强制仅当前用户安装，完全隐藏"安装范围"选择页（§6）
;
; 阶段二：首次安装默认推荐非系统固定磁盘（§8）
;   目标：降低装到 C 盘默认目录、进而触发 360 提示的概率；不做目录拦截，
;   用户仍可在目录页自由改到任意合法路径。
;
;   2026-07-23 实机构建验证结论（对应原注释 A/B）：
;     A. 已验证：静默安装（/S）下 customInit 设 $INSTDIR 后，模板不会再追加
;        ${APP_FILENAME}="MagicDB Studio"，因此必须设全路径 "<盘>:\magic-db\MagicDB Studio"。
;     B. 已验证并修复：System::Call 返回值只能落到 $0-$9（.r0-.r9），写不进 $R8；
;        原写法导致扫描永远落空、回退 %LOCALAPPDATA%。现用 $7/$8，GetDriveType
;        在 Unicode NSIS 下行为正确（D: DriveType=3 被正确选中）。
; ============================================================================

; ----------------------------------------------------------------------------
; Custom directory page
;
; NSIS' built-in directory page disables the Install button for a bare drive
; root such as E:\. Use an nsDialogs page instead so the selected value can be
; normalized immediately and the UI always shows the real installation path.
; ----------------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
  !include "StrContains.nsh"

  Var customDirectoryDialog
  Var customDirectoryEdit
  Var customDirectoryBrowse
  Var customDirectoryUpdating

  ; Define the page functions inside the hook macro. electron-builder loads
  ; this include before LogicLib/nsDialogs, but expands the hook afterwards.
  !macro customPageAfterChangeDir
    Page custom customDirectoryPageCreate customDirectoryPageLeave

  ; Stack contract: input path on top, normalized full installation path returned.
  ;   E:\              -> E:\magic-db\MagicDB Studio
  ;   E:\magic-db      -> E:\magic-db\MagicDB Studio
  ;   E:\Apps          -> E:\Apps\MagicDB Studio
  ;   D:legacy-folder  -> D:\legacy-folder\MagicDB Studio
  Function normalizeInstallationDirectory
    Exch $R0
    Push $R1
    Push $R2
    Push $R3

    StrLen $R1 "$R0"
    StrCmp "$R1" "2" normalize_directory_drive_colon
    IntCmp $R1 2 normalize_directory_append_product normalize_directory_append_product 0

    StrCpy $R2 "$R0" 1 1
    StrCmp "$R2" ":" 0 normalize_directory_append_product

    ; Repair a drive-relative value before applying normal folder rules.
    StrCpy $R2 "$R0" 1 2
    StrCmp "$R2" "\" normalize_directory_root_or_folder
    StrCmp "$R2" "/" normalize_directory_root_or_folder
    StrCpy $R2 "$R0" 2
    StrCpy $R3 "$R0" "" 2
    StrCpy $R0 "$R2\$R3"
    Goto normalize_directory_append_product

  normalize_directory_drive_colon:
    StrCpy $R2 "$R0" 1 1
    StrCmp "$R2" ":" 0 normalize_directory_append_product
    StrCpy $R2 "$R0" 2
    StrCpy $R0 "$R2\magic-db\${APP_FILENAME}"
    Goto normalize_directory_done

  normalize_directory_root_or_folder:
    StrLen $R1 "$R0"
    StrCmp "$R1" "3" 0 normalize_directory_append_product
    StrCpy $R2 "$R0" 2
    StrCpy $R0 "$R2\magic-db\${APP_FILENAME}"
    Goto normalize_directory_done

  normalize_directory_append_product:
    ${StrContains} $R2 "${APP_FILENAME}" "$R0"
    StrCmp "$R2" "" 0 normalize_directory_done
    StrCpy $R3 "$R0" 1 -1
    StrCmp "$R3" "\" normalize_directory_append_direct
    StrCmp "$R3" "/" normalize_directory_append_direct
    StrCpy $R0 "$R0\${APP_FILENAME}"
    Goto normalize_directory_done

  normalize_directory_append_direct:
    StrCpy $R0 "$R0${APP_FILENAME}"

  normalize_directory_done:
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
  FunctionEnd

  Function customDirectoryPageCreate
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    Push "$INSTDIR"
    Call normalizeInstallationDirectory
    Pop $INSTDIR

    !insertmacro MUI_HEADER_TEXT "选择安装位置" "请选择 MagicDB Studio 的安装目录。"
    nsDialogs::Create 1018
    Pop $customDirectoryDialog
    StrCmp $customDirectoryDialog error 0 +2
      Abort

    ${NSD_CreateLabel} 0 0 100% 24u "选择磁盘根目录（例如 E:\）时，将自动补全为 E:\magic-db\MagicDB Studio。"
    Pop $R0

    ${NSD_CreateDirRequest} 0 34u 78% 13u "$INSTDIR"
    Pop $customDirectoryEdit

    ${NSD_CreateBrowseButton} 80% 33u 20% 15u "浏览..."
    Pop $customDirectoryBrowse

    ${NSD_CreateLabel} 0 58u 100% 20u "上方显示的是最终安装目录，安装文件会写入该目录。"
    Pop $R0

    StrCpy $customDirectoryUpdating "0"
    ${NSD_OnChange} $customDirectoryEdit customDirectoryEditChanged
    ${NSD_OnClick} $customDirectoryBrowse customDirectoryBrowseClicked
    nsDialogs::Show
  FunctionEnd

  ; Manual input is expanded as soon as it becomes a complete drive root (E:\).
  Function customDirectoryEditChanged
    StrCmp "$customDirectoryUpdating" "1" custom_directory_edit_done
    ${NSD_GetText} $customDirectoryEdit $R0
    StrLen $R1 "$R0"
    StrCmp "$R1" "3" 0 custom_directory_edit_done
    StrCpy $R2 "$R0" 1 1
    StrCmp "$R2" ":" 0 custom_directory_edit_done
    StrCpy $R2 "$R0" 1 2
    StrCmp "$R2" "\" custom_directory_expand_root
    StrCmp "$R2" "/" 0 custom_directory_edit_done

  custom_directory_expand_root:
    Push "$R0"
    Call normalizeInstallationDirectory
    Pop $R0
    StrCpy $customDirectoryUpdating "1"
    ${NSD_SetText} $customDirectoryEdit "$R0"
    SendMessage $customDirectoryEdit ${EM_SETSEL} -1 -1
    StrCpy $customDirectoryUpdating "0"

  custom_directory_edit_done:
  FunctionEnd

  Function customDirectoryBrowseClicked
    ${NSD_GetText} $customDirectoryEdit $R0
    nsDialogs::SelectFolderDialog "选择安装目录" "$R0"
    Pop $R0
    StrCmp "$R0" "error" custom_directory_browse_done
    StrCmp "$R0" "" custom_directory_browse_done

    Push "$R0"
    Call normalizeInstallationDirectory
    Pop $R0
    StrCpy $customDirectoryUpdating "1"
    ${NSD_SetText} $customDirectoryEdit "$R0"
    SendMessage $customDirectoryEdit ${EM_SETSEL} -1 -1
    StrCpy $customDirectoryUpdating "0"

  custom_directory_browse_done:
  FunctionEnd

  Function customDirectoryPageLeave
    ${NSD_GetText} $customDirectoryEdit $R0
    StrCmp "$R0" "" 0 custom_directory_leave_normalize
    MessageBox MB_OK|MB_ICONEXCLAMATION "请选择安装目录。"
    Abort

  custom_directory_leave_normalize:
    Push "$R0"
    Call normalizeInstallationDirectory
    Pop $INSTDIR
  FunctionEnd
  !macroend
!endif

; ----------------------------------------------------------------------------
; §6 强制仅当前用户安装，跳过安装范围页
; Electron Builder 24.13.3：perMachine=false 仍会插入范围页，allowElevation=false
; 只是禁用“所有用户”选项而不隐藏页面。设 $isForceCurrentInstall=1 才真正跳过。
; ----------------------------------------------------------------------------
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; ----------------------------------------------------------------------------
; §8 首次安装默认目录推荐（DRAFT，需构建验证，见文件头注释 A/B）
; 执行时机：.onInit 中 initMultiUser→setInstallModePerUser 之后（$INSTDIR 已被
; 模板设为"升级=注册表原目录 / 首装=%LOCALAPPDATA%\Programs\MagicDB Studio"）。
; ----------------------------------------------------------------------------
!macro customInit
  ; Preserve an explicit /D selected by the caller. The template has already copied it to $INSTDIR.
  ${StdUtils.GetParameter} $R0 "D" ""
  ${If} $R0 != ""
    Goto done
  ${EndIf}

  ; 1) Preserve a previous install path, but repair legacy drive-relative values such as D:folder.
  ClearErrors
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${IfNot} ${Errors}
  ${AndIf} $R0 != ""
    StrCpy $R1 "$R0" 1 1                    ; second character: drive colon
    StrCpy $R2 "$R0" 1 2                    ; third character: root separator
    StrCmp "$R1" ":" 0 keep_existing       ; preserve non-drive paths such as UNC
    StrCmp "$R2" "\" keep_existing         ; already D:\folder
    StrCmp "$R2" "/" keep_existing          ; already D:/folder

    ; D:folder is drive-relative and disables the directory page install action.
    StrCpy $R3 "$R0" 2
    StrCpy $R4 "$R0" "" 2
    StrCpy $INSTDIR "$R3\$R4"              ; repair to D:\folder
    Goto done

  keep_existing:
    StrCpy $INSTDIR "$R0"
    Goto done
  ${EndIf}

  ; 2) 首装：按 D→Z 找首个"固定磁盘且非系统盘"，设为默认父目录。
  ReadEnvStr $R1 "SystemDrive"            ; 例如 "C:"（不假设一定是 C）
  StrCpy $R2 "DEFGHIJKLMNOPQRSTUVWXYZ"    ; 候选盘符（跳过 A/B/C 由系统盘判断兜底）
  StrLen $R3 $R2
  StrCpy $R4 0                            ; 索引

  scan_loop:
    ${If} $R4 >= $R3
      Goto no_candidate                   ; 无候选 → 保留原生 %LOCALAPPDATA% 回退（§8.6）
    ${EndIf}
    StrCpy $R5 $R2 1 $R4                   ; 单个盘符字母
    StrCpy $R6 "$R5:"                      ; "D:"
    IntOp $R4 $R4 + 1

    StrCmp "$R6" "$R1" scan_loop           ; 跳过系统盘

    StrCpy $7 "$R6\"                       ; "D:\"（GetDriveType 需带尾斜杠）
    ; DRIVE_FIXED = 3。Unicode NSIS 用 t 传字符串。
    ; 注意：System 插件的返回值只能落到 $0-$9（.r0-.r9），写不进 $R0-$R9；
    ; 用 .R8 会让 $R8 永远为空、扫描把每个盘都跳过（2026-07-23 实机验证确认）。
    System::Call 'kernel32::GetDriveType(t r7) i .r8'
    ${If} $8 != 3
      Goto scan_loop                       ; 非固定盘（网络/移动/光驱/不存在）跳过
    ${EndIf}

    ; TODO(spike §9)：可选的真实写权限 + 可用空间测试。写权限测试（CreateDirectory/
    ; FileOpen/Delete/RMDir）与 64 位可用空间比较在 NSIS 中较繁琐，必须在真实 NSIS
    ; 环境验证后再启用；本草案先只按盘型选择，保证"尽量方便安装"。

    StrCpy $INSTDIR "$7magic-db\MagicDB Studio"    ; build from rooted D:\ to prevent D:folder
    Goto done

  no_candidate:
    ; 不覆盖 $INSTDIR，沿用模板的 %LOCALAPPDATA%\Programs\MagicDB Studio（§8.6）

  done:
!macroend
