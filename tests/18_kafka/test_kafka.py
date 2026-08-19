"""Kafka API regression: connection, cluster, topic, produce, and consume."""
import json
import os
import time
import uuid

import requests

from tests.config import BASE_URL
from tests.utils import api_delete, api_post, fail, get_module_name, ok, run_module, skip


KAFKA_BOOTSTRAP_SERVERS = os.environ.get("MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS", "").strip()
KAFKA_ENABLED = (
    os.environ.get("MAGIC_TEST_KAFKA_ENABLED", "false").lower() not in {"0", "false", "no"}
    and bool(KAFKA_BOOTSTRAP_SERVERS)
)
KAFKA_KEEP_TOPIC = os.environ.get("MAGIC_TEST_KAFKA_KEEP_TOPIC", "false").lower() not in {
    "0", "false", "no"
}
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
                start_timestamp = int(time.time() * 1000) - 1_000
                end_timestamp = int(time.time() * 1000) + 5_000
                ranged = api_post(
                    "/api/kafka/messages",
                    {
                        "dataSourceId": data_source_id,
                        "topicName": topic,
                        "partition": sent["partition"],
                        "timestamp": start_timestamp,
                        "endTimestamp": end_timestamp,
                        "limit": 10,
                    },
                    timeout=20,
                )["data"]
                assert all(item.get("timestamp", 0) <= end_timestamp for item in ranged), (
                    "Kafka time-range query returned a message after endTimestamp"
                )
                ok("Kafka time-range read", f"rows={len(ranged)}")
            except Exception as exc:
                fail("Kafka time-range read", exc, mod)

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

            try:
                stream_key = f"stream-{suffix}"
                stream_value = f"Kafka SSE message {suffix}"
                with requests.get(
                    f"{BASE_URL}/api/kafka/consume",
                    params={
                        "dataSourceId": data_source_id,
                        "topicName": topic,
                        "from": "latest",
                        "partition": sent["partition"],
                        "limit": 1,
                    },
                    headers={"Accept": "text/event-stream"},
                    stream=True,
                    timeout=(10, 20),
                ) as response:
                    response.raise_for_status()
                    lines = response.iter_lines(decode_unicode=True)
                    ready = False
                    for line in lines:
                        if line == "event:ping":
                            continue
                        if line.startswith("data:") and line.removeprefix("data:").strip() == "ready":
                            ready = True
                            break
                    assert ready, "Kafka SSE stream did not send the ready event"
                    api_post(
                        "/api/kafka/send-message",
                        {
                            "dataSourceId": data_source_id,
                            "topicName": topic,
                            "partition": sent["partition"],
                            "key": stream_key,
                            "value": stream_value,
                        },
                        timeout=20,
                    )
                    event_data = None
                    for line in lines:
                        if not line or not line.startswith("data:"):
                            continue
                        candidate = json.loads(line.removeprefix("data:").strip())
                        if candidate.get("key") == stream_key:
                            event_data = candidate
                            break
                    assert event_data is not None, "Kafka SSE stream did not deliver the produced message"
                    assert event_data.get("value") == stream_value
                    ok("Kafka SSE consume", f"offset={event_data.get('offset')}")
            except Exception as exc:
                fail("Kafka SSE consume", exc, mod)
    finally:
        if topic_created and data_source_id is not None:
            if KAFKA_KEEP_TOPIC:
                ok("Keep Kafka test topic", topic)
            else:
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
