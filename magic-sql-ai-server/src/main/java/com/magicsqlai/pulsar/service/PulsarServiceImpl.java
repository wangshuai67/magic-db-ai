package com.magicsqlai.pulsar.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.pulsar.config.PulsarConnectionManager;
import com.magicsqlai.pulsar.dto.*;
import com.magicsqlai.pulsar.vo.*;
import com.magicsqlai.service.NativeDataSourceResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

@Service
@RequiredArgsConstructor
public class PulsarServiceImpl implements PulsarService {

    private static final String CREATE_CONFIRMATION_PREFIX = "CREATE ";
    private static final String DELETE_CONFIRMATION_PREFIX = "DELETE ";
    private static final String PROD_CONFIRMATION = "PROD";

    private final PulsarConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        try {
            clusters(dataSourceId);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public boolean testConnection(DataSourceDTO dataSource) {
        try {
            DataSource config = resolve(dataSource);
            String response = get(config, "/admin/v2/clusters");
            return response != null;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public PulsarClustersVO clusters(Long dataSourceId) {
        DataSource config = resolveSaved(dataSourceId);
        String response = get(config, "/admin/v2/clusters");
        List<String> clusters = parseStringArray(response);
        return new PulsarClustersVO(clusters);
    }

    @Override
    public PulsarTenantsVO tenants(Long dataSourceId) {
        DataSource config = resolveSaved(dataSourceId);
        String response = get(config, "/admin/v2/tenants");
        List<String> tenants = parseStringArray(response);
        return new PulsarTenantsVO(tenants);
    }

    @Override
    public PulsarNamespacesVO namespaces(PulsarBaseRequest request, String tenant) {
        DataSource config = resolveSaved(request.getDataSourceId());
        validateNotBlank(tenant, "tenant");
        String response = get(config, "/admin/v2/namespaces/" + urlEncode(tenant));
        List<String> namespaces = parseStringArray(response);
        return new PulsarNamespacesVO(namespaces);
    }

    @Override
    public PulsarTopicsVO topics(PulsarTopicsRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String tenant = validateNotBlank(request.getTenant(), "tenant");
        String namespace = validateNotBlank(request.getNamespace(), "namespace");
        int limit = normalizeLimit(request.getLimit());

        String persistent = get(config,
                "/admin/v2/persistent/" + urlEncode(tenant) + "/" + urlEncode(namespace));
        String nonPersistent = get(config,
                "/admin/v2/non-persistent/" + urlEncode(tenant) + "/" + urlEncode(namespace));

        List<String> allTopics = new ArrayList<>();
        allTopics.addAll(parseStringArray(persistent));
        allTopics.addAll(parseStringArray(nonPersistent));
        allTopics.sort(String::compareTo);

        int offset = decodeOffset(request.getContinuationToken());
        int end = Math.min(offset + limit, allTopics.size());
        List<String> page = allTopics.subList(offset, end);

        String nextToken = end < allTopics.size() ? encodeOffset(end) : null;
        return new PulsarTopicsVO(page, nextToken);
    }

    @Override
    public void createTopic(PulsarTopicCreateRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String topic = validateNotBlank(request.getTopic(), "topic");

        validateAllowWrite(config);
        validateConfirmation(request.getConfirmation(), CREATE_CONFIRMATION_PREFIX + topic,
                "Create requires exact confirmation: CREATE " + topic);

        put(config, "/admin/v2/" + topic, "");
    }

    @Override
    public void deleteTopic(PulsarTopicDeleteRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String topic = validateNotBlank(request.getTopic(), "topic");

        validateAllowWrite(config);
        validateConfirmation(request.getConfirmation(), DELETE_CONFIRMATION_PREFIX + topic,
                "Delete requires exact confirmation: DELETE " + topic);
        validateProdConfirmation(config, request.getProdConfirmation());

        delete(config, "/admin/v2/" + topic);
    }

    private String get(DataSource config, String path) {
        return executeHttp(config, "GET", path, null);
    }

    private void put(DataSource config, String path, String body) {
        executeHttp(config, "PUT", path, body);
    }

    private void delete(DataSource config, String path) {
        executeHttp(config, "DELETE", path, null);
    }

    private String executeHttp(DataSource config, String method, String path, String body) {
        try {
            HttpClient client = connectionManager.client(config);
            HttpRequest request = connectionManager.request(config, method, path, body);
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());

            if (response.statusCode() >= 400) {
                throw new BusinessException(response.statusCode(),
                        "Pulsar " + method + " " + path + " failed: " + response.body());
            }

            return response.body();
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Pulsar " + method + " request failed: " + e.getMessage(), e);
        }
    }

    private DataSource resolveSaved(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, DbTypeEnum.PULSAR);
    }

    private DataSource resolve(DataSourceDTO dto) {
        return dataSourceResolver.resolve(dto, DbTypeEnum.PULSAR);
    }

    private String validateNotBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new BusinessException(fieldName + " is required");
        }
        return value;
    }

    private int normalizeLimit(Integer limit) {
        if (limit == null || limit < 1) {
            return 100;
        }
        return Math.min(limit, 500);
    }

    private void validateAllowWrite(DataSource config) {
        JsonNode properties = parseProperties(config.getProperties());
        boolean allowWrite = properties != null && properties.has("allowWrite")
                && properties.get("allowWrite").asBoolean(false);
        if (!allowWrite) {
            throw new BusinessException(403, "Write operations forbidden: allowWrite not enabled");
        }
    }

    private void validateConfirmation(String actual, String expected, String message) {
        if (actual == null || !actual.equals(expected)) {
            throw new BusinessException(403, message);
        }
    }

    private void validateProdConfirmation(DataSource config, String prodConfirmation) {
        boolean isProd = "PROD".equalsIgnoreCase(config.getEnvironment());
        if (isProd) {
            if (prodConfirmation == null || !PROD_CONFIRMATION.equals(prodConfirmation)) {
                throw new BusinessException(403, "PROD operations require exact confirmation: " + PROD_CONFIRMATION);
            }
        }
    }

    private List<String> parseStringArray(String json) {
        try {
            JsonNode node = objectMapper.readTree(json);
            List<String> result = new ArrayList<>();
            if (node.isArray()) {
                node.forEach(item -> result.add(item.asText()));
            }
            return result;
        } catch (Exception e) {
            throw new BusinessException("Failed to parse Pulsar response", e);
        }
    }

    private JsonNode parseProperties(String json) {
        if (json == null || json.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            return objectMapper.readTree(json);
        } catch (Exception e) {
            return objectMapper.createObjectNode();
        }
    }

    private String urlEncode(String segment) {
        if (segment.contains("/") || segment.contains("..")) {
            throw new BusinessException("Invalid path segment: " + segment);
        }
        return segment;
    }

    private int decodeOffset(String token) {
        if (token == null || token.isBlank()) {
            return 0;
        }
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(token));
            return Integer.parseInt(decoded);
        } catch (Exception e) {
            return 0;
        }
    }

    private String encodeOffset(int offset) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(String.valueOf(offset).getBytes());
    }
}
