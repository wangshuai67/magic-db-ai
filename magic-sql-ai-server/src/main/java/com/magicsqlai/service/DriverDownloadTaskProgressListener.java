package com.magicsqlai.service;

public interface DriverDownloadTaskProgressListener {

    void onStage(String stage, String message, boolean cancelable, Long completedUnits, Long totalUnits);

    boolean isCancellationRequested();

    default void onWarning(String message) {
    }
}