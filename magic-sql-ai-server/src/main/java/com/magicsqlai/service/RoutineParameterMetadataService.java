package com.magicsqlai.service;

import com.magicsqlai.vo.RoutineParameterVO;

import java.sql.SQLException;
import java.util.List;

/**
 * 存储过程 / 函数参数元数据查询。
 * <p>
 * 独立于 {@link MetadataService} 与 {@link DatabaseObjectMetadataService}，
 * 不修改任何既有契约。P0-C 提供独立过程 / 函数参数枚举，
 * P1-D 在兼容入口之外增加 Oracle Package 成员重载精确定位。
 */
public interface RoutineParameterMetadataService {

    /**
     * 查询单个过程 / 函数的参数清单。
     *
     * @param dataSourceId 数据源 ID
     * @param databaseName 库名（SQL Server 为 catalog；Oracle 无 catalog 概念，作为 owner 兜底）
     * @param schemaName   schema / owner，Oracle 优先取该值
     * @param routineName  过程 / 函数名
     * @param packageName  所属 Package 名，为空表示独立过程（Oracle 用 {@code PACKAGE_NAME IS NULL} 过滤）
     * @return 按序号升序的参数清单；确认对象无参数时返回空列表
     */
    List<RoutineParameterVO> getRoutineParameters(Long dataSourceId, String databaseName, String schemaName,
                                                  String routineName, String packageName) throws SQLException;

    /**
     * 精确查询 Oracle Package 成员的某个重载。独立过程 / 函数可继续使用五参数方法。
     *
     * @param subprogramId Oracle {@code ALL_ARGUMENTS.SUBPROGRAM_ID}，Package 成员应传入
     * @param overload     Oracle 重载序号；无重载时传空，并与 {@code OVERLOAD IS NULL} 精确匹配
     */
    List<RoutineParameterVO> getRoutineParameters(Long dataSourceId, String databaseName, String schemaName,
                                                  String routineName, String packageName,
                                                  Integer subprogramId, String overload) throws SQLException;

    /**
     * PostgreSQL 可用 objectKind + argSignature 精确定位同名重载；其它方言忽略这两个附加字段。
     */
    default List<RoutineParameterVO> getRoutineParameters(Long dataSourceId, String databaseName, String schemaName,
                                                          String routineName, String packageName,
                                                          Integer subprogramId, String overload,
                                                          String objectKind, String argSignature) throws SQLException {
        return getRoutineParameters(dataSourceId, databaseName, schemaName, routineName, packageName,
                subprogramId, overload);
    }
}
