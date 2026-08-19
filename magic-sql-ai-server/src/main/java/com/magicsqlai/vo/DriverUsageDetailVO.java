package com.magicsqlai.vo;

/** Safe driver-usage detail. It intentionally contains no SQL or connection credentials. */
public record DriverUsageDetailVO(Long dataSourceId, String name,
                                  int activeConnections, int activeExecutions) {
}
