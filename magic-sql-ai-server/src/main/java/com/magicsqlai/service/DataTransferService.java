package com.magicsqlai.service;

import com.magicsqlai.dto.DataTransferDTO;
import com.magicsqlai.vo.DataMigrationPrecheckVO;
import com.magicsqlai.vo.DataTransferPreviewVO;
import com.magicsqlai.vo.DataTransferProgressVO;
import com.magicsqlai.vo.DataTransferResultVO;

public interface DataTransferService {
    DataMigrationPrecheckVO precheckMigration(DataTransferDTO dto);
    DataTransferPreviewVO previewTransfer(DataTransferDTO dto);
    DataTransferResultVO executeTransfer(DataTransferDTO dto);
    String executeTransferAsync(DataTransferDTO dto);
    DataTransferProgressVO getProgress(String taskId);
}
