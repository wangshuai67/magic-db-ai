package com.magicsqlai.service;

import com.magicsqlai.dto.DriverDownloadTelemetry;

public interface DriverDownloadTaskProgressListener {

    void onStage(String stage, String message, boolean cancelable, Long completedUnits, Long totalUnits);

    boolean isCancellationRequested();

    default void onWarning(String message) {
    }

    default void onTelemetry(DriverDownloadTelemetry telemetry) {
    }
}