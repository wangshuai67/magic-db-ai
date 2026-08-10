"""Kafka API regression: connection, cluster, topic, produce, and consume."""
import json
import os
import time
import uuid

from tests.utils import api_delete, api_post, fail, get_module_name, ok, run_module, skip


KAFKA_BOOTSTRAP_SERVERS = os.environ.get("MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS", "").strip()
KAFKA_ENABLED = (
    os.environ.get("MAGIC_TEST_KAFKA_ENABLED", "false").lower() not in {"0", "false", "no"}
    and bool(KAFKA_BOOTSTRAP_SERVERS)
)
if KAFKA_BOOTSTRAP_SERVERS:
    KAFKA_HOST, KAFKA_PORT_TEXT = KAFKA_BOOTSTRAP_SERVERS.rsplit(":", 1)
    KAFKA_PORT = int(KAFKA_PORT_TEXT)
else:
    KAFKA_HOST, KAFKA_PORT = "", 0


def kafka_payload(name):
    return {
        "name": name,
        "dbType": "Kafka",
        "host": KAFKA_HOST,
        "port": KAFKA_PORT,
        "properties": json.dumps(
            {
                "bootstrapServers": KAFKA_BOOTSTRAP_SERVERS,
                "securityProtocol": "PLAINTEXT",
                "requestTimeoutMs": 5000,
                "apiTimeoutMs": 10000,
                "pollTimeoutMs": 500,
                "acks": "all",
            }
        ),
    }


def test_all():
    mod = get_module_name()
    if not KAFKA_ENABLED:
        skip(
            "Kafka API regression",
            "set MAGIC_TEST_KAFKA_ENABLED=true and configure MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS",
        )
        return

    suffix = uuid.uuid4().hex
    topic = f"magic_kafka_api_it_{suffix}"
    message_key = f"key-{suffix}"
    message_value = f"Kafka automation message {suffix}"
    payload = kafka_payload(f"auto-kafka-{suffix}")
    data_source_id = None
    topic_created = False

    try:
        try:
            result = api_post("/api/kafka/test-connection", payload, timeout=20)
            assert result["data"] is True, "unsaved Kafka connection returned false"
            ok("Kafka unsaved connection", KAFKA_BOOTSTRAP_SERVERS)
        except Exception as exc:
            fail("Kafka unsaved connection", exc, mod)

        try:
            result = api_post("/api/datasource", payload)
            created = result["data"]
            data_source_id = created.get("id") if isinstance(created, dict) else created
            assert data_source_id is not None, "Kafka datasource creation returned no id"
            ok("Create Kafka datasource", f"id={data_source_id}")
        except Exception as exc:
            fail("Create Kafka datasource", exc, mod)
            return

        saved_payload = {**payload, "id": data_source_id}
        try:
            result = api_post("/api/kafka/test-connection", saved_payload, timeout=20)
            assert result["data"] is True, "saved Kafka connection returned false"
            ok("Kafka saved connection", KAFKA_BOOTSTRAP_SERVERS)
        except Exception as exc:
            fail("Kafka saved connection", exc, mod)

        try:
            result = api_post("/api/kafka/cluster", {"dataSourceId": data_source_id}, timeout=20)
            nodes = result["data"]
            assert nodes, "Kafka cluster returned no nodes"
            assert any(node.get("controller") for node in nodes), "Kafka cluster returned no controller"
            ok("Kafka cluster metadata", f"nodes={len(nodes)}")
        except Exception as exc:
            fail("Kafka cluster metadata", exc, mod)

        try:
            api_post(
                "/api/kafka/create-topic",
                {
                    "dataSourceId": data_source_id,
                    "topicName": topic,
                    "partitions": 1,
                    "replicationFactor": 1,
                },
                timeout=20,
            )
            topic_created = True
            ok("Kafka create topic", topic)
        except Exception as exc:
            fail("Kafka create topic", exc, mod)
            return

        try:
            result = api_post(
                "/api/kafka/topics",
                {"dataSourceId": data_source_id, "includeInternal": False},
                timeout=20,
            )
            topic_names = {item.get("name") for item in result["data"]}
            assert topic in topic_names, f"topic list does not contain {topic}"
            ok("Kafka topic list", topic)
        except Exception as exc:
            fail("Kafka topic list", exc, mod)

        sent = None
        try:
            result = api_post(
                "/api/kafka/send-message",
                {
                    "dataSourceId": data_source_id,
                    "topicName": topic,
                    "key": message_key,
                    "value": message_value,
                },
                timeout=20,
            )
            sent = result["data"]
            assert sent.get("topic") == topic
            assert sent.get("offset") is not None
            ok("Kafka send message", f"partition={sent.get('partition')}, offset={sent.get('offset')}")
        except Exception as exc:
            fail("Kafka send message", exc, mod)

        if sent:
            try:
                deadline = time.time() + 10
                matched = None
                while time.time() < deadline and matched is None:
                    result = api_post(
                        "/api/kafka/messages",
                        {
                            "dataSourceId": data_source_id,
                            "topicName": topic,
                            "partition": sent["partition"],
                            "offset": sent["offset"],
                            "limit": 10,
                        },
                        timeout=20,
                    )
                    matched = next(
                        (
                            item
                            for item in result["data"]
                            if item.get("key") == message_key and item.get("value") == message_value
                        ),
                        None,
                    )
                    if matched is None:
                        time.sleep(0.5)
                assert matched is not None, "sent Kafka message was not read before timeout"
                ok("Kafka read message", f"offset={matched.get('offset')}")
            except Exception as exc:
                fail("Kafka read message", exc, mod)
    finally:
        if topic_created and data_source_id is not None:
            try:
                api_post(
                    "/api/kafka/delete-topic",
                    {"dataSourceId": data_source_id, "topicName": topic},
                    timeout=20,
                )
                ok("Kafka delete topic", topic)
            except Exception as exc:
                fail("Kafka delete topic", exc, mod)
        if data_source_id is not None:
            try:
                api_delete(f"/api/datasource/{data_source_id}")
                ok("Delete Kafka datasource", f"id={data_source_id}")
            except Exception as exc:
                fail("Delete Kafka datasource", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("Kafka integration", test_all))
