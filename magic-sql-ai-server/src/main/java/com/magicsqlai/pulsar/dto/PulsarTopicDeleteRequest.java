package com.magicsqlai.pulsar.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class PulsarTopicDeleteRequest extends PulsarBaseRequest {

    @NotBlank(message = "topic is required")
    private String topic;

    @NotBlank(message = "confirmation is required")
    private String confirmation;

    private String prodConfirmation;
}
