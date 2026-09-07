package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 存储过程 / 函数的单个参数元数据。
 * <p>
 * 字段语义遵循「诚实降级」：数据库无法提供的信息一律为 {@code null} 或
 * {@link #defaultKnowledge} = {@code UNKNOWN}，不猜测、不用默认值伪装成真实元数据。
 * 尤其是 SQL Server 普通 T-SQL 过程无法可靠判断参数是否有默认值，
 * 一律标 {@code UNKNOWN}，绝不标 {@code YES}。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RoutineParameterVO {

    /**
     * 参数名。
     * Oracle 函数返回值（POSITION=0）无参数名；SQL Server 以 {@code @} 开头。
     * 数据库未提供名字时由后端降级为 {@code arg<ordinal>}（RETURN 除外）。
     */
    private String name;

    /** 展示用数据类型（Oracle 组合 TYPE_OWNER/TYPE_NAME/TYPE_SUBNAME；SQL Server 取 TYPE_NAME(user_type_id)） */
    private String dataType;

    /**
     * 参数方向：{@code IN} / {@code OUT} / {@code INOUT} / {@code TABLE} / {@code RETURN} / {@code UNKNOWN}。
     * PostgreSQL TABLE 参数是函数输出列，不作为调用实参；
     * SQL Server 的 {@code is_output=1} 映射为 {@code INOUT}（T-SQL OUTPUT 参数同时可传入），
     * 不简单当纯 OUT。
     */
    private String mode;

    /** 参数序号（Oracle 用 POSITION，SQL Server 用 parameter_id；RETURN 为 0） */
    private Integer ordinal;

    /**
     * 是否有默认值的「已知程度」：{@code YES} / {@code NO} / {@code UNKNOWN}。
     * 不用 boolean，避免把「不知道」压成 false 或 true。
     */
    private String defaultKnowledge;

    /** 默认值字面量（仅在数据库可靠提供时有值，否则 null） */
    private String defaultValue;

    /** 所属 Package 名（Oracle Package 成员才有值，独立过程为 null） */
    private String packageName;

    /** Oracle 重载序号（无重载为 null） */
    private String overload;

    /** Oracle 子程序 ID（非 Package 成员为 null） */
    private Integer subprogramId;

    /** 长度（SQL Server max_length；不可得为 null） */
    private Integer maxLength;

    /** 精度（SQL Server precision；不可得为 null） */
    private Integer precision;

    /** 小数位（SQL Server scale；不可得为 null） */
    private Integer scale;
}
