"""信创数据库迁移执行 API 的错误契约回归。"""
from tests.utils import api_post, fail, ok

mod = "13 迁移执行"
PATH = "/api/migration/execute"


def _assert_bad_request(result, expected_message):
    assert isinstance(result, dict), f"错误响应应为 dict，实际 {type(result).__name__}"
    assert result.get("code") == 400, f"code={result.get('code')}"
    assert result.get("data") is None, f"错误响应 data 应为空，实际 {result.get('data')!r}"
    message = result.get("message")
    assert isinstance(message, str) and expected_message in message, \
        f"message={message!r}, 应包含 {expected_message!r}"


def _expect_bad_request(name, payload, expected_message):
    try:
        result = api_post(PATH, payload, expect_code=400)
        _assert_bad_request(result, expected_message)
        ok(name, f"code=400, message={result['message']}")
    except Exception as exc:
        fail(name, exc, mod)


def test_all():
    print(f"\n{'=' * 60}\n {mod}\n{'=' * 60}")
    _expect_bad_request(
        "缺targetConnectionId返回400",
        {"sourceConnectionId": 100, "tables": ["users"]},
        "targetConnectionId 不能为空",
    )
    _expect_bad_request(
        "缺tables返回400",
        {"sourceConnectionId": 100, "targetConnectionId": 200},
        "tables 不能为空",
    )
    _expect_bad_request(
        "无效数据源ID返回400",
        {
            "sourceConnectionId": 99999,
            "targetConnectionId": 88888,
            "tables": ["users"],
            "migrateStructure": True,
            "migrateData": False,
            "migrateForeignKeys": False,
        },
        "源数据源不存在: 99999",
    )
    _expect_bad_request(
        "空表列表返回400",
        {"sourceConnectionId": 100, "targetConnectionId": 200, "tables": []},
        "tables 不能为空",
    )


if __name__ == "__main__":
    test_all()
