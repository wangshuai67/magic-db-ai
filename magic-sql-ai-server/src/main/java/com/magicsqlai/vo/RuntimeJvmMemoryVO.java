package com.magicsqlai.vo;

import lombok.Data;

@Data
public class RuntimeJvmMemoryVO {
    private Integer heapUsedMb;
    private Integer heapCommittedMb;
    private Integer heapMaxMb;
}
