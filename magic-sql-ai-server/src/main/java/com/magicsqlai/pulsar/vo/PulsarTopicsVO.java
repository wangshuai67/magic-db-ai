package com.magicsqlai.pulsar.vo;

import java.util.List;

public record PulsarTopicsVO(
        List<String> topics,
        String nextContinuationToken
) {
}
