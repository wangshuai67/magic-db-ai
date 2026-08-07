package com.magicsqlai.service;

import com.magicsqlai.dto.backup.ConnectionBackupExportRequest;
import com.magicsqlai.dto.backup.ConnectionBackupInspectResponse;

/**
 * 连接备份导出/预览服务。
 */
public interface ConnectionBackupService {

    /**
     * 导出加密备份包：解密全部数据源与 SSH 配置凭据，与 clientMetadata 打包为内层 payload，
     * 再用口令派生密钥加密为信封 JSON 字节。
     */
    byte[] exportBackup(ConnectionBackupExportRequest request);

    /**
     * 预览备份包：只解密校验并返回 sections 计数、冲突预览与 SHA-256 指纹，不写库。
     */
    ConnectionBackupInspectResponse inspectBackup(byte[] envelope, char[] passphrase);
}
