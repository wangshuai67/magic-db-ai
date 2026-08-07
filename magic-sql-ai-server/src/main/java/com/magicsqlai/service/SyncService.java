package com.magicsqlai.service;

import com.magicsqlai.dto.SyncCompareDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.dto.SyncScriptDTO;
import com.magicsqlai.vo.SyncCompareResultVO;
import com.magicsqlai.vo.SyncExecuteResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;

import java.sql.SQLException;

public interface SyncService {
    SyncCompareResultVO compareStructure(SyncCompareDTO dto) throws SQLException;
    SyncScriptResultVO generateSyncScripts(SyncScriptDTO dto) throws SQLException;
    SyncExecuteResultVO executeSyncScripts(SyncExecuteDTO dto);
}
