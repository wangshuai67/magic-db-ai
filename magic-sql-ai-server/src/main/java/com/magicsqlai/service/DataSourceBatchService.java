package com.magicsqlai.service;

import com.magicsqlai.dto.DataSourceBatchFolderDTO;
import com.magicsqlai.dto.DataSourceBatchIdsDTO;
import com.magicsqlai.vo.DataSourceBatchResultVO;
import com.magicsqlai.vo.DataSourceVO;

public interface DataSourceBatchService {

    DataSourceVO duplicate(Long id);

    DataSourceBatchResultVO testConnections(DataSourceBatchIdsDTO dto);

    DataSourceBatchResultVO updateFolder(DataSourceBatchFolderDTO dto);

    DataSourceBatchResultVO delete(DataSourceBatchIdsDTO dto);
}
