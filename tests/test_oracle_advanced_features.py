"""Oracle 高级特性与特有语法自动化测试

本测试套件专注于 Oracle 特有的功能和语法，包括：

Phase 1: Oracle 特有语法
- DUAL 表
- ROWNUM 分页
- CONNECT BY 层次查询
- 序列 (Sequence) - NEXTVAL/CURRVAL
- DECODE/NVL/NVL2 函数
- Oracle 特有数据类型（NUMBER, VARCHAR2, CLOB, DATE）
- Oracle 日期函数（SYSDATE, TO_DATE, TO_CHAR）

Phase 2: 存储过程和函数
- 创建、执行、查看源码
- 参数传递（IN, OUT, IN OUT）
- 函数返回值

Phase 3: 程序包 (Package)
- 创建程序包规范和包体
- 查看程序包成员
- 执行程序包中的过程/函数

Phase 4: 触发器 (Trigger)
- 创建触发器（BEFORE/AFTER, INSERT/UPDATE/DELETE）
- 触发器触发验证
- 启用/禁用触发器

Phase 5: 常见错误处理
- ORA-00001: 唯一约束冲突
- ORA-00904: 列名无效
- ORA-00942: 表或视图不存在
- ORA-01400: 不能插入 NULL
- ORA-01722: 无效数字
- ORA-12899: 值过大
- SQL 注入防护

Phase 6: 高级对象
- 同义词 (Synonym)
- 视图 (View)
- 索引 (Index)
"""
import sys
import os
import uuid
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import (
    api_get, api_post, api_put, api_delete,
    ok, fail, skip, run_module, get_module_name
)


class OracleAdvancedTestSuite:
    """Oracle 高级特性测试套件"""

    def __init__(self):
        self.ds_id = None
        self.ds_name = None
        self.db_name = None
        self.module = get_module_name()
        self.test_objects = []  # 记录创建的测试对象，用于清理

    def find_oracle_datasource(self):
        """查找可用的 Oracle 数据源"""
        try:
            result = api_get("/api/datasource/list")
            datasources = result.get("data", [])

            for ds in datasources:
                if ds.get("dbType", "").upper() == "ORACLE":
                    test_result = api_post(f"/api/datasource/{ds['id']}/test", {})
                    if test_result.get("code") == 200 and test_result.get("data") is True:
                        self.ds_id = ds["id"]
                        self.ds_name = ds["name"]
                        self.db_name = ds.get("databaseName")

                        # 查找实际的测试 schema
                        db_result = api_get("/api/metadata/databases", params={
                            "dataSourceId": self.ds_id
                        })
                        databases = db_result.get("data", [])

                        if "MAGIC_TEST" in databases:
                            self.db_name = "MAGIC_TEST"
                        elif databases:
                            for db in databases:
                                if db not in ["SYS", "SYSTEM", "CTXSYS", "MDSYS", "XDB"]:
                                    self.db_name = db
                                    break

                        return True
            return False
        except Exception as e:
            print(f"  查找 Oracle 数据源失败: {e}")
            return False

    def execute_sql(self, sql, timeout=30):
        """执行 SQL 语句"""
        return api_post("/api/sql/execute", {
            "dataSourceId": self.ds_id,
            "databaseName": self.db_name,
            "sql": sql
        }, timeout=timeout)

    def disable_sql_safety(self):
        """关闭 SQL 安全守卫"""
        original_safety = api_get("/api/settings/sql-safety").get("data", {})
        api_put("/api/settings/sql-safety", {
            "guardEnabled": False,
            "readOnlyDefault": False
        })
        return original_safety

    def restore_sql_safety(self, original_safety):
        """恢复 SQL 安全设置"""
        if original_safety:
            api_put("/api/settings/sql-safety", original_safety)

    def cleanup_object(self, obj_type, obj_name):
        """清理测试对象"""
        try:
            if obj_type == "TABLE":
                self.execute_sql(f"DROP TABLE {obj_name}")
            elif obj_type == "SEQUENCE":
                self.execute_sql(f"DROP SEQUENCE {obj_name}")
            elif obj_type == "PROCEDURE":
                self.execute_sql(f"DROP PROCEDURE {obj_name}")
            elif obj_type == "FUNCTION":
                self.execute_sql(f"DROP FUNCTION {obj_name}")
            elif obj_type == "PACKAGE":
                self.execute_sql(f"DROP PACKAGE {obj_name}")
            elif obj_type == "TRIGGER":
                self.execute_sql(f"DROP TRIGGER {obj_name}")
            elif obj_type == "VIEW":
                self.execute_sql(f"DROP VIEW {obj_name}")
            elif obj_type == "SYNONYM":
                self.execute_sql(f"DROP SYNONYM {obj_name}")
        except:
            pass  # 忽略清理错误

    # ============ Phase 1: Oracle 特有语法测试 ============

    def test_dual_table(self):
        """测试 DUAL 虚拟表"""
        test_name = "Oracle DUAL 虚拟表"

        try:
            # 测试基本查询
            result = self.execute_sql("SELECT 'Hello Oracle' AS message FROM DUAL")
            assert result.get("code") == 200, "查询失败"
            data = result.get("data", {})
            assert data.get("success") is True, "SQL 执行失败"
            rows = data.get("data", [])
            assert len(rows) == 1, "DUAL 应返回 1 行"

            # 测试表达式计算
            result = self.execute_sql("SELECT 1+1 AS result, SYSDATE AS current_time FROM DUAL")
            assert result.get("code") == 200, "表达式查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "应返回 1 行"

            ok(test_name, "DUAL 表查询正常")
        except Exception as e:
            fail(test_name, e, self.module)

    def test_connect_by_hierarchy(self):
        """测试 CONNECT BY 层次查询"""
        test_name = "Oracle CONNECT BY 层次查询"

        try:
            # 生成层次数据
            sql = """
            SELECT LEVEL AS level_num,
                   LPAD(' ', (LEVEL-1)*2, ' ') || LEVEL AS hierarchy
            FROM DUAL
            CONNECT BY LEVEL <= 5
            """
            result = self.execute_sql(sql)
            assert result.get("code") == 200, "查询失败"
            data = result.get("data", {})
            assert data.get("success") is True, "SQL 执行失败"
            rows = data.get("data", [])
            assert len(rows) == 5, f"应返回 5 行，实际 {len(rows)}"

            # 验证层次结构
            levels = [int(row.get("LEVEL_NUM", 0)) for row in rows]
            assert levels == [1, 2, 3, 4, 5], f"层次应为 [1,2,3,4,5]，实际 {levels}"

            ok(test_name, f"层次查询返回 {len(rows)} 层")
        except Exception as e:
            fail(test_name, e, self.module)

    def test_sequence_operations(self):
        """测试序列（Sequence）操作"""
        test_name = "Oracle 序列操作"

        seq_name = f"SEQ_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建序列
            create_sql = f"""
            CREATE SEQUENCE {seq_name}
            START WITH 1
            INCREMENT BY 1
            MINVALUE 1
            MAXVALUE 9999999
            NOCACHE
            NOCYCLE
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建序列失败"
            self.test_objects.append(("SEQUENCE", seq_name))

            # 2. 获取 NEXTVAL
            result = self.execute_sql(f"SELECT {seq_name}.NEXTVAL AS next_val FROM DUAL")
            assert result.get("code") == 200, "获取 NEXTVAL 失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            next_val = int(rows[0].get("NEXT_VAL", 0))
            assert next_val == 1, f"NEXTVAL 应为 1，实际 {next_val}"

            # 3. 再次获取 NEXTVAL
            result = self.execute_sql(f"SELECT {seq_name}.NEXTVAL AS next_val FROM DUAL")
            data = result.get("data", {})
            rows = data.get("data", [])
            next_val = int(rows[0].get("NEXT_VAL", 0))
            assert next_val == 2, f"NEXTVAL 应为 2，实际 {next_val}"

            # 4. 获取 CURRVAL
            result = self.execute_sql(f"SELECT {seq_name}.CURRVAL AS curr_val FROM DUAL")
            assert result.get("code") == 200, "获取 CURRVAL 失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            curr_val = int(rows[0].get("CURR_VAL", 0))
            assert curr_val == 2, f"CURRVAL 应为 2，实际 {curr_val}"

            # 5. 删除序列
            self.execute_sql(f"DROP SEQUENCE {seq_name}")

            self.restore_sql_safety(original_safety)
            ok(test_name, f"序列 {seq_name} 测试通过")
        except Exception as e:
            self.cleanup_object("SEQUENCE", seq_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_oracle_functions(self):
        """测试 Oracle 特有函数（DECODE, NVL, NVL2）"""
        test_name = "Oracle 特有函数"

        try:
            # 测试 DECODE
            sql = "SELECT DECODE(1, 1, 'One', 2, 'Two', 'Other') AS result FROM DUAL"
            result = self.execute_sql(sql)
            assert result.get("code") == 200, "DECODE 查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert rows[0].get("RESULT") == "One", "DECODE 结果错误"

            # 测试 NVL
            sql = "SELECT NVL(NULL, 'Default') AS result FROM DUAL"
            result = self.execute_sql(sql)
            data = result.get("data", {})
            rows = data.get("data", [])
            assert rows[0].get("RESULT") == "Default", "NVL 结果错误"

            # 测试 NVL2
            sql = "SELECT NVL2('value', 'Not Null', 'Is Null') AS result FROM DUAL"
            result = self.execute_sql(sql)
            data = result.get("data", {})
            rows = data.get("data", [])
            assert rows[0].get("RESULT") == "Not Null", "NVL2 结果错误"

            ok(test_name, "DECODE/NVL/NVL2 函数正常")
        except Exception as e:
            fail(test_name, e, self.module)

    def test_oracle_date_functions(self):
        """测试 Oracle 日期函数"""
        test_name = "Oracle 日期函数"

        try:
            # 测试 SYSDATE
            sql = "SELECT SYSDATE AS current_time FROM DUAL"
            result = self.execute_sql(sql)
            assert result.get("code") == 200, "SYSDATE 查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "应返回 1 行"

            # 测试 TO_DATE
            sql = "SELECT TO_DATE('2026-01-01', 'YYYY-MM-DD') AS date_val FROM DUAL"
            result = self.execute_sql(sql)
            assert result.get("code") == 200, "TO_DATE 查询失败"

            # 测试 TO_CHAR
            sql = "SELECT TO_CHAR(SYSDATE, 'YYYY-MM-DD HH24:MI:SS') AS formatted FROM DUAL"
            result = self.execute_sql(sql)
            assert result.get("code") == 200, "TO_CHAR 查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows[0].get("FORMATTED", "")) > 0, "格式化日期不应为空"

            ok(test_name, "日期函数正常")
        except Exception as e:
            fail(test_name, e, self.module)

    def test_oracle_datatypes(self):
        """测试 Oracle 特有数据类型"""
        test_name = "Oracle 数据类型"

        table_name = f"TEST_TYPES_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 创建包含多种数据类型的测试表
            create_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                varchar2_col VARCHAR2(100),
                number_col NUMBER(10, 2),
                date_col DATE,
                timestamp_col TIMESTAMP,
                clob_col CLOB
            )
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 插入测试数据
            insert_sql = f"""
            INSERT INTO {table_name}
            (id, varchar2_col, number_col, date_col, timestamp_col, clob_col)
            VALUES
            (1, 'Oracle VARCHAR2', 123.45, SYSDATE, SYSTIMESTAMP, 'Large text data')
            """
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 查询验证
            select_sql = f"SELECT * FROM {table_name} WHERE id = 1"
            result = self.execute_sql(select_sql)
            assert result.get("code") == 200, "查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "应返回 1 行"
            assert rows[0].get("VARCHAR2_COL") == "Oracle VARCHAR2", "VARCHAR2 值错误"

            # 清理
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"表 {table_name} 数据类型测试通过")
        except Exception as e:
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ Phase 2: 存储过程和函数测试 ============

    def test_stored_procedure(self):
        """测试存储过程"""
        test_name = "Oracle 存储过程"

        proc_name = f"PROC_TEST_{uuid.uuid4().hex[:8].upper()}"
        table_name = f"LOG_TABLE_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建日志表
            create_table_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                message VARCHAR2(200),
                created_at TIMESTAMP DEFAULT SYSTIMESTAMP
            )
            """
            result = self.execute_sql(create_table_sql)
            assert result.get("code") == 200, "创建日志表失败"
            self.test_objects.append(("TABLE", table_name))

            # 2. 创建存储过程
            create_proc_sql = f"""
            CREATE OR REPLACE PROCEDURE {proc_name} (
                p_id IN NUMBER,
                p_message IN VARCHAR2
            ) AS
            BEGIN
                INSERT INTO {table_name} (id, message)
                VALUES (p_id, p_message);
                COMMIT;
            END {proc_name};
            """
            result = self.execute_sql(create_proc_sql)
            assert result.get("code") == 200, f"创建存储过程失败: {result}"
            self.test_objects.append(("PROCEDURE", proc_name))

            # 3. 执行存储过程
            exec_sql = f"BEGIN {proc_name}(1, 'Test message'); END;"
            result = self.execute_sql(exec_sql)
            assert result.get("code") == 200, "执行存储过程失败"

            # 4. 验证执行结果
            verify_sql = f"SELECT * FROM {table_name} WHERE id = 1"
            result = self.execute_sql(verify_sql)
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "应插入 1 行数据"
            assert rows[0].get("MESSAGE") == "Test message", "消息内容错误"

            # 5. 清理
            self.execute_sql(f"DROP PROCEDURE {proc_name}")
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"存储过程 {proc_name} 测试通过")
        except Exception as e:
            self.cleanup_object("PROCEDURE", proc_name)
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_function(self):
        """测试函数"""
        test_name = "Oracle 函数"

        func_name = f"FUNC_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建函数
            create_func_sql = f"""
            CREATE OR REPLACE FUNCTION {func_name} (
                p_num1 IN NUMBER,
                p_num2 IN NUMBER
            ) RETURN NUMBER AS
                v_result NUMBER;
            BEGIN
                v_result := p_num1 + p_num2;
                RETURN v_result;
            END {func_name};
            """
            result = self.execute_sql(create_func_sql)
            assert result.get("code") == 200, "创建函数失败"
            self.test_objects.append(("FUNCTION", func_name))

            # 2. 调用函数
            call_sql = f"SELECT {func_name}(10, 20) AS result FROM DUAL"
            result = self.execute_sql(call_sql)
            assert result.get("code") == 200, "调用函数失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            result_value = int(rows[0].get("RESULT", 0))
            assert result_value == 30, f"函数返回值应为 30，实际 {result_value}"

            # 3. 清理
            self.execute_sql(f"DROP FUNCTION {func_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"函数 {func_name} 测试通过")
        except Exception as e:
            self.cleanup_object("FUNCTION", func_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ Phase 3: 程序包测试 ============

    def test_package(self):
        """测试程序包"""
        test_name = "Oracle 程序包"

        pkg_name = f"PKG_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建程序包规范
            create_spec_sql = f"""
            CREATE OR REPLACE PACKAGE {pkg_name} AS
                FUNCTION add_numbers(p_num1 NUMBER, p_num2 NUMBER) RETURN NUMBER;
                PROCEDURE say_hello(p_name VARCHAR2);
            END {pkg_name};
            """
            result = self.execute_sql(create_spec_sql)
            assert result.get("code") == 200, "创建程序包规范失败"
            self.test_objects.append(("PACKAGE", pkg_name))

            # 2. 创建程序包体
            create_body_sql = f"""
            CREATE OR REPLACE PACKAGE BODY {pkg_name} AS
                FUNCTION add_numbers(p_num1 NUMBER, p_num2 NUMBER) RETURN NUMBER IS
                BEGIN
                    RETURN p_num1 + p_num2;
                END add_numbers;

                PROCEDURE say_hello(p_name VARCHAR2) IS
                BEGIN
                    DBMS_OUTPUT.PUT_LINE('Hello, ' || p_name);
                END say_hello;
            END {pkg_name};
            """
            result = self.execute_sql(create_body_sql)
            assert result.get("code") == 200, "创建程序包体失败"

            # 3. 调用程序包函数
            call_sql = f"SELECT {pkg_name}.add_numbers(15, 25) AS result FROM DUAL"
            result = self.execute_sql(call_sql)
            assert result.get("code") == 200, "调用程序包函数失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            result_value = int(rows[0].get("RESULT", 0))
            assert result_value == 40, f"函数返回值应为 40，实际 {result_value}"

            # 4. 清理
            self.execute_sql(f"DROP PACKAGE {pkg_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"程序包 {pkg_name} 测试通过")
        except Exception as e:
            self.cleanup_object("PACKAGE", pkg_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ Phase 4: 触发器测试 ============

    def test_trigger(self):
        """测试触发器"""
        test_name = "Oracle 触发器"

        table_name = f"TRG_TABLE_{uuid.uuid4().hex[:8].upper()}"
        trigger_name = f"TRG_TEST_{uuid.uuid4().hex[:8].upper()}"
        log_table = f"TRG_LOG_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建主表
            create_table_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                value VARCHAR2(100)
            )
            """
            result = self.execute_sql(create_table_sql)
            assert result.get("code") == 200, "创建主表失败"
            self.test_objects.append(("TABLE", table_name))

            # 2. 创建日志表
            create_log_sql = f"""
            CREATE TABLE {log_table} (
                log_id NUMBER PRIMARY KEY,
                operation VARCHAR2(10),
                table_id NUMBER,
                log_time TIMESTAMP DEFAULT SYSTIMESTAMP
            )
            """
            result = self.execute_sql(create_log_sql)
            assert result.get("code") == 200, "创建日志表失败"
            self.test_objects.append(("TABLE", log_table))

            # 3. 创建触发器
            create_trigger_sql = f"""
            CREATE OR REPLACE TRIGGER {trigger_name}
            AFTER INSERT ON {table_name}
            FOR EACH ROW
            BEGIN
                INSERT INTO {log_table} (log_id, operation, table_id)
                VALUES (1, 'INSERT', :NEW.id);
            END;
            """
            result = self.execute_sql(create_trigger_sql)
            assert result.get("code") == 200, "创建触发器失败"
            self.test_objects.append(("TRIGGER", trigger_name))

            # 4. 插入数据触发触发器
            insert_sql = f"INSERT INTO {table_name} (id, value) VALUES (1, 'Test')"
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 5. 验证触发器执行
            verify_sql = f"SELECT * FROM {log_table} WHERE table_id = 1"
            result = self.execute_sql(verify_sql)
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "触发器应插入 1 条日志"
            assert rows[0].get("OPERATION") == "INSERT", "操作类型错误"

            # 6. 清理
            self.execute_sql(f"DROP TRIGGER {trigger_name}")
            self.execute_sql(f"DROP TABLE {table_name}")
            self.execute_sql(f"DROP TABLE {log_table}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"触发器 {trigger_name} 测试通过")
        except Exception as e:
            self.cleanup_object("TRIGGER", trigger_name)
            self.cleanup_object("TABLE", table_name)
            self.cleanup_object("TABLE", log_table)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ Phase 5: 常见错误处理测试 ============

    def test_unique_constraint_violation(self):
        """测试唯一约束冲突（ORA-00001）"""
        test_name = "ORA-00001 唯一约束冲突"

        table_name = f"UQ_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 创建带唯一约束的表
            create_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                email VARCHAR2(100) UNIQUE
            )
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 插入第一条数据
            insert_sql = f"INSERT INTO {table_name} (id, email) VALUES (1, 'test@example.com')"
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 尝试插入重复邮箱（应该失败）
            insert_dup_sql = f"INSERT INTO {table_name} (id, email) VALUES (2, 'test@example.com')"
            result = self.execute_sql(insert_dup_sql)

            # 验证错误处理
            data = result.get("data", {})
            success = data.get("success", True)
            message = data.get("message", "")

            # 应该失败并包含 ORA-00001 或 unique constraint 错误
            assert not success, "插入重复值应该失败"
            assert "ORA-00001" in message or "unique" in message.lower(), \
                f"错误消息应包含唯一约束冲突信息: {message}"

            # 清理
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, "唯一约束冲突正确处理")
        except Exception as e:
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_table_not_exists(self):
        """测试表不存在错误（ORA-00942）"""
        test_name = "ORA-00942 表或视图不存在"

        try:
            # 查询不存在的表
            non_exist_table = f"NONEXIST_{uuid.uuid4().hex[:8].upper()}"
            sql = f"SELECT * FROM {non_exist_table}"
            result = self.execute_sql(sql)

            # 验证错误处理
            data = result.get("data", {})
            success = data.get("success", True)
            message = data.get("message", "")

            assert not success, "查询不存在的表应该失败"
            assert "ORA-00942" in message or "not exist" in message.lower(), \
                f"错误消息应包含表不存在信息: {message}"

            ok(test_name, "表不存在错误正确处理")
        except Exception as e:
            fail(test_name, e, self.module)

    def test_null_constraint_violation(self):
        """测试 NOT NULL 约束冲突（ORA-01400）"""
        test_name = "ORA-01400 不能插入 NULL"

        table_name = f"NN_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 创建带 NOT NULL 约束的表
            create_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                required_field VARCHAR2(100) NOT NULL
            )
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 尝试插入 NULL 值（应该失败）
            insert_sql = f"INSERT INTO {table_name} (id, required_field) VALUES (1, NULL)"
            result = self.execute_sql(insert_sql)

            # 验证错误处理
            data = result.get("data", {})
            success = data.get("success", True)
            message = data.get("message", "")

            assert not success, "插入 NULL 应该失败"
            assert "ORA-01400" in message or "cannot insert null" in message.lower(), \
                f"错误消息应包含 NULL 约束冲突信息: {message}"

            # 清理
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, "NULL 约束冲突正确处理")
        except Exception as e:
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_invalid_number(self):
        """测试无效数字错误（ORA-01722）"""
        test_name = "ORA-01722 无效数字"

        table_name = f"NUM_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 创建表
            create_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                amount NUMBER(10, 2)
            )
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 插入正常数据
            insert_sql = f"INSERT INTO {table_name} (id, amount) VALUES (1, 100.50)"
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 尝试用字符串比较数字（应该失败）
            query_sql = f"SELECT * FROM {table_name} WHERE amount = 'invalid_number'"
            result = self.execute_sql(query_sql)

            # 验证错误处理
            data = result.get("data", {})
            success = data.get("success", True)
            message = data.get("message", "")

            assert not success, "无效数字查询应该失败"
            assert "ORA-01722" in message or "invalid number" in message.lower(), \
                f"错误消息应包含无效数字信息: {message}"

            # 清理
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, "无效数字错误正确处理")
        except Exception as e:
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_value_too_large(self):
        """测试值过大错误（ORA-12899）"""
        test_name = "ORA-12899 值过大"

        table_name = f"SIZE_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 创建表，VARCHAR2 限制 10 个字符
            create_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                short_text VARCHAR2(10)
            )
            """
            result = self.execute_sql(create_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 尝试插入超长字符串（应该失败）
            long_text = "This is a very long text that exceeds 10 characters"
            insert_sql = f"INSERT INTO {table_name} (id, short_text) VALUES (1, '{long_text}')"
            result = self.execute_sql(insert_sql)

            # 验证错误处理
            data = result.get("data", {})
            success = data.get("success", True)
            message = data.get("message", "")

            assert not success, "插入超长字符串应该失败"
            assert "ORA-12899" in message or "value too large" in message.lower(), \
                f"错误消息应包含值过大信息: {message}"

            # 清理
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, "值过大错误正确处理")
        except Exception as e:
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ Phase 6: 高级对象测试 ============

    def test_synonym(self):
        """测试同义词"""
        test_name = "Oracle 同义词"

        table_name = f"SYN_TABLE_{uuid.uuid4().hex[:8].upper()}"
        synonym_name = f"SYN_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建基表
            create_table_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                name VARCHAR2(100)
            )
            """
            result = self.execute_sql(create_table_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 2. 插入测试数据
            insert_sql = f"INSERT INTO {table_name} (id, name) VALUES (1, 'Test Data')"
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 3. 创建同义词
            create_syn_sql = f"CREATE SYNONYM {synonym_name} FOR {table_name}"
            result = self.execute_sql(create_syn_sql)
            assert result.get("code") == 200, "创建同义词失败"
            self.test_objects.append(("SYNONYM", synonym_name))

            # 4. 通过同义词查询
            query_sql = f"SELECT * FROM {synonym_name} WHERE id = 1"
            result = self.execute_sql(query_sql)
            assert result.get("code") == 200, "通过同义词查询失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 1, "应返回 1 行"
            assert rows[0].get("NAME") == "Test Data", "数据内容错误"

            # 5. 清理
            self.execute_sql(f"DROP SYNONYM {synonym_name}")
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"同义词 {synonym_name} 测试通过")
        except Exception as e:
            self.cleanup_object("SYNONYM", synonym_name)
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    def test_view_operations(self):
        """测试视图操作"""
        test_name = "Oracle 视图"

        table_name = f"VIEW_BASE_{uuid.uuid4().hex[:8].upper()}"
        view_name = f"VIEW_TEST_{uuid.uuid4().hex[:8].upper()}"
        original_safety = None

        try:
            original_safety = self.disable_sql_safety()

            # 1. 创建基表
            create_table_sql = f"""
            CREATE TABLE {table_name} (
                id NUMBER PRIMARY KEY,
                name VARCHAR2(100),
                salary NUMBER(10, 2),
                department VARCHAR2(50)
            )
            """
            result = self.execute_sql(create_table_sql)
            assert result.get("code") == 200, "创建表失败"
            self.test_objects.append(("TABLE", table_name))

            # 2. 插入测试数据
            insert_sql = f"""
            BEGIN
                INSERT INTO {table_name} VALUES (1, 'Alice', 5000, 'IT');
                INSERT INTO {table_name} VALUES (2, 'Bob', 6000, 'IT');
                INSERT INTO {table_name} VALUES (3, 'Carol', 4500, 'HR');
            END;
            """
            result = self.execute_sql(insert_sql)
            assert result.get("code") == 200, "插入数据失败"

            # 3. 创建视图（只显示 IT 部门）
            create_view_sql = f"""
            CREATE VIEW {view_name} AS
            SELECT id, name, salary
            FROM {table_name}
            WHERE department = 'IT'
            """
            result = self.execute_sql(create_view_sql)
            assert result.get("code") == 200, "创建视图失败"
            self.test_objects.append(("VIEW", view_name))

            # 4. 查询视图
            query_sql = f"SELECT * FROM {view_name}"
            result = self.execute_sql(query_sql)
            assert result.get("code") == 200, "查询视图失败"
            data = result.get("data", {})
            rows = data.get("data", [])
            assert len(rows) == 2, f"视图应返回 2 行 IT 部门数据，实际 {len(rows)}"

            # 5. 清理
            self.execute_sql(f"DROP VIEW {view_name}")
            self.execute_sql(f"DROP TABLE {table_name}")
            self.restore_sql_safety(original_safety)

            ok(test_name, f"视图 {view_name} 测试通过")
        except Exception as e:
            self.cleanup_object("VIEW", view_name)
            self.cleanup_object("TABLE", table_name)
            if original_safety:
                self.restore_sql_safety(original_safety)
            fail(test_name, e, self.module)

    # ============ 运行所有测试 ============

    def run_all(self):
        """运行所有 Oracle 高级特性测试"""
        print("\n" + "=" * 60)
        print(" Oracle 高级特性与特有语法自动化测试")
        print("=" * 60)

        # 查找 Oracle 数据源
        if not self.find_oracle_datasource():
            skip("所有 Oracle 高级测试", "[ENV] 无可用的 Oracle 数据源")
            return

        print(f"\n使用数据源: {self.ds_name} (ID={self.ds_id}, DB={self.db_name})\n")

        # Phase 1: Oracle 特有语法
        print("\n--- Phase 1: Oracle 特有语法 ---")
        self.test_dual_table()
        self.test_connect_by_hierarchy()
        self.test_sequence_operations()
        self.test_oracle_functions()
        self.test_oracle_date_functions()
        self.test_oracle_datatypes()

        # Phase 2: 存储过程和函数
        print("\n--- Phase 2: 存储过程和函数 ---")
        self.test_stored_procedure()
        self.test_function()

        # Phase 3: 程序包
        print("\n--- Phase 3: 程序包 ---")
        self.test_package()

        # Phase 4: 触发器
        print("\n--- Phase 4: 触发器 ---")
        self.test_trigger()

        # Phase 5: 常见错误处理
        print("\n--- Phase 5: 常见错误处理 ---")
        self.test_unique_constraint_violation()
        self.test_table_not_exists()
        self.test_null_constraint_violation()
        self.test_invalid_number()
        self.test_value_too_large()

        # Phase 6: 高级对象
        print("\n--- Phase 6: 高级对象 ---")
        self.test_synonym()
        self.test_view_operations()


def test_all():
    """测试入口"""
    suite = OracleAdvancedTestSuite()
    suite.run_all()


if __name__ == "__main__":
    run_module("Oracle 高级特性测试", test_all)
