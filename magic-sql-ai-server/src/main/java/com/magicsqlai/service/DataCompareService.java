package com.magicsqlai.service;

import com.magicsqlai.dto.DataCompareDTO;
import com.magicsqlai.dto.DataCompareRowsDTO;
import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.vo.CompareProgressVO;
import com.magicsqlai.vo.DataCompareResultVO;
import com.magicsqlai.vo.MultiTableDataCompareResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;

import java.sql.SQLException;

public interface DataCompareService {

    DataCompareResultVO compareData(DataCompareDTO dto) throws SQLException;

    DataCompareResultVO compareRows(DataCompareRowsDTO dto) throws SQLException;

    MultiTableDataCompareResultVO compareMultipleTables(DataCompareDTO dto) throws SQLException;

    CompareProgressVO getProgress(String taskId);

    SyncScriptResultVO generateDataSyncScripts(DataCompareScriptDTO dto) throws SQLException;
}
