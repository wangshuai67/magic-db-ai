package com.magicsqlai.service;

import com.magicsqlai.dto.SchemaChangeDdlHistoryQueryDTO;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.SchemaChangeDdlHistoryVO;

public interface SchemaChangeDdlHistoryService {
    PageResult<SchemaChangeDdlHistoryVO> searchHistory(SchemaChangeDdlHistoryQueryDTO query);
}
