package com.magicsqlai.service;

import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.vo.ExplainPlanVO;

public interface ExplainPlanService {
    ExplainPlanVO explain(SqlExecuteDTO dto);
}