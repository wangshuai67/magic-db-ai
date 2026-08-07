package com.magicsqlai.kafka.dto;

import lombok.Data;

@Data
public class KafkaTopicListRequest extends KafkaBaseRequest {
    private Boolean includeInternal = false;
}
