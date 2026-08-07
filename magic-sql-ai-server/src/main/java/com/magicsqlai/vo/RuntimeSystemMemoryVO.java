package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class RuntimeSystemMemoryVO {
    private Integer totalMemoryMb;
    private Integer defaultJvmMaxHeapMb;
    private Integer maxRecommendedHeapMb;
    private List<Integer> presetsMb;
}
