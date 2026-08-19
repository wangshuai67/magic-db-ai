package com.magicsqlai.driver.registry;

import com.magicsqlai.common.BusinessException;

/**
 * 下载任务创建后 Registry 锁发生变化，旧任务不能安全重试。
 */
public class DriverRegistryChangedException extends BusinessException {

    public DriverRegistryChangedException() {
        super(409, "REGISTRY_CHANGED");
    }
}
