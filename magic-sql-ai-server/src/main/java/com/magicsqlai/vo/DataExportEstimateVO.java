package com.magicsqlai.vo;

import lombok.Builder;
import lombok.Data;

@Data
@Builder
public class DataExportEstimateVO {

    private long estimatedRows;

    private long ordinaryThresholdRows;

    private boolean ordinaryExportSupported;

    private String channelRecommendation;

    private String message;
}
