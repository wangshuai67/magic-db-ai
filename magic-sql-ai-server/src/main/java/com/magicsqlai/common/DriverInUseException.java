package com.magicsqlai.common;

import com.magicsqlai.vo.DriverUsageDetailVO;

import java.util.List;

public class DriverInUseException extends BusinessException {

    public static final String ERROR_CODE = "DRIVER_IN_USE";

    private final List<DriverUsageDetailVO> details;

    public DriverInUseException(List<DriverUsageDetailVO> details) {
        super(409, "驱动正在使用中，无法更新运行时");
        this.details = details == null ? List.of() : List.copyOf(details);
    }

    public String getErrorCode() {
        return ERROR_CODE;
    }

    public List<DriverUsageDetailVO> getDetails() {
        return details;
    }
}
