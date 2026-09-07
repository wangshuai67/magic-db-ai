import { describe, it, expect } from 'vitest'
import {
  buildManualRoutineTemplate,
  buildRoutineExecutionSql,
  qualifiedRoutineName,
  routineExecutionWarnings,
  routineParameterSqlValue,
  shouldIncludeParameter,
  shouldUseNamedArguments,
  isOracleDialect,
  isSqlServerDialect,
} from '../../utils/routineExecutionSql'
import type { RoutineParameterValue } from '../../types/routineParameter'

function param(over: Partial<RoutineParameterValue> = {}): RoutineParameterValue {
  return {
    name: 'P_NAME',
    dataType: 'VARCHAR2',
    mode: 'IN',
    ordinal: 1,
    defaultKnowledge: 'NO',
    value: '',
    useNull: false,
    useDefault: false,
    ...over,
  }
}

describe('方言识别', () => {
  it('识别 Oracle 系（含分隔符差异写法）', () => {
    expect(isOracleDialect('ORACLE')).toBe(true)
    expect(isOracleDialect('oceanbase_oracle')).toBe(true)
    expect(isOracleDialect('OCEANBASEORACLE')).toBe(true)
    expect(isOracleDialect('DM')).toBe(true)
    expect(isOracleDialect('MYSQL')).toBe(false)
    expect(isOracleDialect(undefined)).toBe(false)
  })

  it('识别 SQL Server 的多种写法', () => {
    expect(isSqlServerDialect('SQLSERVER')).toBe(true)
    expect(isSqlServerDialect('sql_server')).toBe(true)
    expect(isSqlServerDialect('SQL Server')).toBe(true)
    expect(isSqlServerDialect('POSTGRESQL')).toBe(false)
  })
})

describe('qualifiedRoutineName', () => {
  it('SQL Server 用中括号并转义右括号', () => {
    const sql = qualifiedRoutineName({ dbType: 'SQLSERVER', schemaName: 'we]ird', routineName: 'usp_x' })
    expect(sql).toBe('[we]]ird].[usp_x]')
  })

  it('Oracle 三段式 schema.package.routine 且大写', () => {
    const sql = qualifiedRoutineName({
      dbType: 'ORACLE', schemaName: 'hr', packageName: 'emp_pkg', routineName: 'add_emp'
    })
    expect(sql).toBe('"HR"."EMP_PKG"."ADD_EMP"')
  })

  it('schema 缺失时只引用对象名', () => {
    expect(qualifiedRoutineName({ dbType: 'MYSQL', routineName: 'p_do' })).toBe('`p_do`')
  })
})

describe('SQL Server EXEC 生成', () => {
  it('生成带 @ 前缀命名实参，字符串转义单引号', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'SQLSERVER', schemaName: 'dbo', routineName: 'usp_add',
      parameters: [
        param({ name: '@p_name', dataType: 'nvarchar', ordinal: 1, value: "O'Brien" }),
        param({ name: 'p_count', dataType: 'int', ordinal: 2, value: '3' }),
        param({ name: '@p_enabled', dataType: 'bit', ordinal: 3, value: 'true' }),
      ],
    })
    expect(sql).toBe("EXEC [dbo].[usp_add] @p_name = 'O''Brien', @p_count = 3, @p_enabled = 1;")
  })

  it('无参数时不生成空括号', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'SQLSERVER', schemaName: 'dbo', routineName: 'usp_noop', parameters: [],
    })
    expect(sql).toBe('EXEC [dbo].[usp_noop];')
  })

  it('bit 类型 false 归一化为 0，Oracle 系为 FALSE', () => {
    expect(routineParameterSqlValue('SQLSERVER', param({ dataType: 'bit', value: 'no' }))).toBe('0')
    expect(routineParameterSqlValue('ORACLE', param({ dataType: 'boolean', value: 'yes' }))).toBe('TRUE')
  })
})

describe('Oracle PL/SQL Block 生成', () => {
  it('生成 BEGIN ... END; 并按 ordinal 排序', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'ORACLE', schemaName: 'HR', routineName: 'ADD_EMP',
      parameters: [
        param({ name: 'P_AGE', dataType: 'NUMBER', ordinal: 2, value: '30' }),
        param({ name: 'P_NAME', dataType: 'VARCHAR2', ordinal: 1, value: 'Ann' }),
      ],
    })
    expect(sql).toBe('BEGIN\n  "HR"."ADD_EMP"(\n    \'Ann\',\n    30\n  );\nEND;')
  })

  it('省略中间默认参数后，后续实参必须用命名参数', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'ORACLE', schemaName: 'HR', routineName: 'ADD_EMP',
      parameters: [
        param({ name: 'P_NAME', ordinal: 1, value: 'Ann' }),
        param({ name: 'P_DEPT', ordinal: 2, defaultKnowledge: 'YES', useDefault: true }),
        param({ name: 'P_AGE', dataType: 'NUMBER', ordinal: 3, value: '30' }),
      ],
    })
    expect(sql).toContain('"P_NAME" => \'Ann\'')
    expect(sql).toContain('"P_AGE" => 30')
    expect(sql).not.toContain('P_DEPT')
  })

  it('未省略默认参数时使用位置实参', () => {
    const sorted = [param({ name: 'A', ordinal: 1 }), param({ name: 'B', ordinal: 2 })]
    expect(shouldUseNamedArguments('ORACLE', sorted)).toBe(false)
  })

  it('SQL Server 不启用 => 命名实参语法', () => {
    const sorted = [
      param({ name: 'A', ordinal: 1, defaultKnowledge: 'YES', useDefault: true }),
      param({ name: 'B', ordinal: 2 }),
    ]
    expect(shouldUseNamedArguments('SQLSERVER', sorted)).toBe(false)
  })
})

describe('默认值省略策略', () => {
  it('defaultKnowledge=YES 且勾选用默认值才省略', () => {
    expect(shouldIncludeParameter(param({ defaultKnowledge: 'YES', useDefault: true }))).toBe(false)
  })

  it('defaultKnowledge=UNKNOWN 不自动省略，避免生成语义不同的调用', () => {
    expect(shouldIncludeParameter(param({ defaultKnowledge: 'UNKNOWN', useDefault: true }))).toBe(true)
    expect(shouldIncludeParameter(param({ defaultKnowledge: 'NO', useDefault: true }))).toBe(true)
  })

  it('RETURN 参数不作为实参出现', () => {
    expect(shouldIncludeParameter(param({ mode: 'RETURN', name: 'RETURN_VALUE' }))).toBe(false)
  })

  it('方向 UNKNOWN 的参数按输入参数处理', () => {
    expect(shouldIncludeParameter(param({ mode: 'UNKNOWN' }))).toBe(true)
  })

  it('OUT 参数不作为输入实参，INOUT 仍然要传入', () => {
    expect(shouldIncludeParameter(param({ mode: 'OUT' }))).toBe(false)
    expect(shouldIncludeParameter(param({ mode: 'INOUT' }))).toBe(true)
  })
})

describe('实参字面量策略', () => {
  it('勾选 NULL 或留空都生成 NULL', () => {
    expect(routineParameterSqlValue('ORACLE', param({ useNull: true, value: 'x' }))).toBe('NULL')
    expect(routineParameterSqlValue('ORACLE', param({ value: '   ' }))).toBe('NULL')
  })

  it('数字类型不加引号，其它类型加引号', () => {
    expect(routineParameterSqlValue('MYSQL', param({ dataType: 'decimal', value: ' 12.5 ' }))).toBe('12.5')
    expect(routineParameterSqlValue('MYSQL', param({ dataType: 'varchar', value: '12.5' }))).toBe("'12.5'")
  })

  it('无法识别的布尔字面量退化为字符串，不猜真假', () => {
    expect(routineParameterSqlValue('SQLSERVER', param({ dataType: 'bit', value: 'maybe' }))).toBe("'maybe'")
  })
})

describe('不支持能力的显式提示', () => {
  it('OUT / INOUT 参数生成注释提示，不静默丢弃', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'SQLSERVER', schemaName: 'dbo', routineName: 'usp_out',
      parameters: [param({ name: '@p_total', dataType: 'int', mode: 'INOUT', ordinal: 1, value: '0' })],
    })
    expect(sql).toContain('-- ')
    expect(sql).toContain('OUTPUT')
    expect(sql).toContain('@p_total')
  })

  it('REF CURSOR 等复杂类型给出手工编辑提示', () => {
    const warnings = routineExecutionWarnings(
      [param({ name: 'P_CUR', dataType: 'REF CURSOR', mode: 'OUT' })], 'ORACLE'
    )
    expect(warnings.some(w => w.includes('复杂类型'))).toBe(true)
    expect(warnings.some(w => w.includes('不自动回收'))).toBe(true)
  })

  it('方向未知时提示执行前检查', () => {
    const warnings = routineExecutionWarnings([param({ mode: 'UNKNOWN' })], 'ORACLE')
    expect(warnings.some(w => w.includes('方向未知'))).toBe(true)
  })

  it('全 IN 参数不产生任何注释噪音', () => {
    expect(routineExecutionWarnings([param({ mode: 'IN', dataType: 'VARCHAR2' })], 'ORACLE')).toEqual([])
  })
})

describe('函数与其它方言', () => {
  it('Oracle 函数走 SELECT ... FROM DUAL', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'ORACLE', schemaName: 'HR', routineName: 'GET_NAME', objectKind: 'function',
      parameters: [param({ name: 'P_ID', dataType: 'NUMBER', ordinal: 1, value: '7' })],
    })
    expect(sql).toBe('SELECT "HR"."GET_NAME"(7) AS result FROM DUAL;')
  })

  it('MySQL 函数走 SELECT 无 FROM DUAL', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'MYSQL', routineName: 'fn_x', objectKind: 'function',
      parameters: [param({ name: 'a', dataType: 'int', ordinal: 1, value: '1' })],
    })
    expect(sql).toBe('SELECT `fn_x`(1) AS result;')
  })

  it('PostgreSQL 无参函数与过程生成可直接执行的空参数 SQL', () => {
    expect(buildRoutineExecutionSql({
      dbType: 'POSTGRESQL', schemaName: 'public', routineName: 'f_ping',
      objectKind: 'function', parameters: [],
    })).toBe('SELECT "public"."f_ping"() AS result;')
    expect(buildRoutineExecutionSql({
      dbType: 'POSTGRESQL', schemaName: 'public', routineName: 'p_ping',
      objectKind: 'procedure', parameters: [],
    })).toBe('CALL "public"."p_ping"();')
  })

  it('PostgreSQL 仅把 IN / INOUT 作为实参，OUT / TABLE 只产生提示', () => {
    const parameters = [
      param({ name: 'p_in', dataType: 'integer', mode: 'IN', ordinal: 1, value: '1' }),
      param({ name: 'p_out', dataType: 'text', mode: 'OUT', ordinal: 2 }),
      param({ name: 'p_both', dataType: 'integer', mode: 'INOUT', ordinal: 3, value: '2' }),
      param({ name: 'row_value', dataType: 'text', mode: 'TABLE', ordinal: 4 }),
    ]
    const sql = buildRoutineExecutionSql({
      dbType: 'POSTGRESQL', schemaName: 'public', routineName: 'p_do', parameters,
    })

    const callSql = sql.split('\n').at(-1)
    expect(callSql).toBe('CALL "public"."p_do"(1, 2);')
    expect(callSql).not.toContain('p_out')
    expect(callSql).not.toContain('row_value')
    expect(routineExecutionWarnings(parameters, 'POSTGRESQL').join('\n')).toContain('TABLE')
  })

  it('其它方言过程走标准 CALL', () => {
    const sql = buildRoutineExecutionSql({
      dbType: 'POSTGRESQL', schemaName: 'public', routineName: 'p_do',
      parameters: [param({ name: 'a', dataType: 'int', ordinal: 1, value: '1' })],
    })
    expect(sql).toBe('CALL "public"."p_do"(1);')
  })
})

describe('手工降级模板', () => {
  it('各方言均带占位符与降级说明', () => {
    expect(buildManualRoutineTemplate({ dbType: 'SQLSERVER', schemaName: 'dbo', routineName: 'usp_x' }))
      .toBe('-- 参数元数据不可用，已降级为手工模板，请自行补全实参\nEXEC [dbo].[usp_x] <param1>;')
    expect(buildManualRoutineTemplate({ dbType: 'ORACLE', routineName: 'p_x' }))
      .toContain('BEGIN\n  "P_X"(<param1>);\nEND;')
    expect(buildManualRoutineTemplate({ dbType: 'MYSQL', routineName: 'p_x' }))
      .toContain('CALL `p_x`(<param1>);')
    expect(buildManualRoutineTemplate({ dbType: 'ORACLE', routineName: 'fn_x', objectKind: 'function' }))
      .toContain('SELECT "FN_X"(<param1>) AS result FROM DUAL;')
  })
})
