package com.magicsqlai.service;

import com.magicsqlai.vo.DbObjectInfoVO;

import java.sql.SQLException;
import java.util.List;

/**
 * 强类型数据库对象元数据查询。
 * <p>
 * 与 {@link MetadataService#getFunctions} / {@link MetadataService#getProcedures} 的
 * {@code List<String>} 契约并存，不替换、不修改旧接口。
 */
public interface DatabaseObjectMetadataService {

    /**
     * 枚举数据库程序对象（函数 / 存储过程 / Oracle Package / Package Body）。
     *
     * @param dataSourceId 数据源 ID
     * @param databaseName 库名（SQL Server 为 catalog；Oracle 无 catalog 概念，兼容旧调用作为 owner 兜底）
     * @param schemaName   schema / owner，Oracle 优先取该值
     * @param objectKind   过滤类型：{@code function} / {@code procedure} / {@code package}
     *                     / {@code package_body}；为空表示全部程序对象
     */
    List<DbObjectInfoVO> getObjects(Long dataSourceId, String databaseName, String schemaName, String objectKind)
            throws SQLException;

    /**
     * 枚举 Oracle Package 内的成员过程 / 函数（P1-D）。
     * <p>
     * 返回的每个成员以 {@code owner + packageName + name + subprogramId + overload} 唯一标识，
     * 仅靠 {@code name} 无法区分同名重载，调用方必须携带 {@code subprogramId} / {@code overload}
     * 才能进一步查询该重载的参数。
     * <p>
     * 非 Oracle 系数据源返回空列表（不抛异常）：SQL Server 无 Package 概念。
     *
     * @param dataSourceId 数据源 ID
     * @param databaseName 库名，Oracle 无 catalog 概念，仅作 owner 兜底
     * @param schemaName   owner，优先取该值
     * @param packageName  Package 名，必填；为空返回空列表，禁止无 Package 过滤的全库扫描
     */
    List<DbObjectInfoVO> getPackageMembers(Long dataSourceId, String databaseName, String schemaName,
                                          String packageName) throws SQLException;
}
