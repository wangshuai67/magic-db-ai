package com.magicsqlai.zookeeper.exception;

import com.magicsqlai.common.BusinessException;

public class ZooKeeperVersionConflictException extends BusinessException {

    private final String path;
    private final Integer expectedVersion;
    private final Integer actualVersion;

    public ZooKeeperVersionConflictException(String path, Integer expectedVersion, Integer actualVersion) {
        super(409, buildMessage(path, expectedVersion, actualVersion));
        this.path = path;
        this.expectedVersion = expectedVersion;
        this.actualVersion = actualVersion;
    }

    public String getPath() {
        return path;
    }

    public Integer getExpectedVersion() {
        return expectedVersion;
    }

    public Integer getActualVersion() {
        return actualVersion;
    }

    private static String buildMessage(String path, Integer expectedVersion, Integer actualVersion) {
        String actual = actualVersion == null ? "unknown" : actualVersion.toString();
        return "ZooKeeper node version conflict at " + path
                + ": expected " + expectedVersion + ", actual " + actual;
    }
}
