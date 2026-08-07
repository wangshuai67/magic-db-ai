package com.magicsqlai.dto.backup;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * 连接备份导出请求。
 */
@Data
public class ConnectionBackupExportRequest {

    @NotBlank(message = "备份口令不能为空")
    private String passphrase;

    /**
     * 客户端版本号，写入信封与内层 payload 并绑定到 AAD；缺省用服务端配置版本。
     */
    private String appVersion;

    @Valid
    private BackupClientMetadata clientMetadata;
}
