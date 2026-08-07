package com.magicsqlai.config;

import lombok.Data;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Data
@Component
public class SqlSafetyConfig {

    /** 桌面客户端默认关闭：不拦截使用者自己的 SQL。需要防手滑时在设置里开启。 */
    @Value("${sql.safety.guard-enabled:false}")
    private boolean guardEnabled;

    /** 默认非只读：写入/DDL 是本地客户端的日常操作，不做默认禁止。 */
    @Value("${sql.safety.read-only-default:false}")
    private boolean readOnlyDefault;
}
