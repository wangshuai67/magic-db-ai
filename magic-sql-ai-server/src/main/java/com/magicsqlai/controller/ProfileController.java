package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataSyncProfileDTO;
import com.magicsqlai.dto.DataTransferProfileDTO;
import com.magicsqlai.entity.DataSyncProfile;
import com.magicsqlai.entity.DataTransferProfile;
import com.magicsqlai.mapper.DataSyncProfileMapper;
import com.magicsqlai.mapper.DataTransferProfileMapper;
import com.magicsqlai.vo.DataSyncProfileVO;
import com.magicsqlai.vo.DataTransferProfileVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.stream.Collectors;

@Slf4j
@RestController
@RequestMapping("/api/profile")
@RequiredArgsConstructor
public class ProfileController {

    private final DataSyncProfileMapper syncProfileMapper;
    private final DataTransferProfileMapper transferProfileMapper;
    private final ObjectMapper objectMapper;

    // ─── Data Sync Profile ──────────────────────────────────────

    @GetMapping("/sync")
    public Result<List<DataSyncProfileVO>> listSyncProfiles() {
        log.info("[profile] listSyncProfiles");
        List<DataSyncProfile> list = syncProfileMapper.selectList(
                new LambdaQueryWrapper<DataSyncProfile>().orderByDesc(DataSyncProfile::getCreateTime));
        List<DataSyncProfileVO> result = list.stream().map(this::toSyncVO).collect(Collectors.toList());
        log.info("[profile] listSyncProfiles success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/sync")
    public Result<DataSyncProfileVO> saveSyncProfile(@Valid @RequestBody DataSyncProfileDTO dto) {
        log.info("[profile] saveSyncProfile id={} name={}", dto.getId(), dto.getName());
        DataSyncProfile entity = new DataSyncProfile();
        BeanUtils.copyProperties(dto, entity);
        if (dto.getTableNames() != null) {
            try { entity.setTableNames(objectMapper.writeValueAsString(dto.getTableNames())); }
            catch (JsonProcessingException e) { entity.setTableNames("[]"); }
        }
        if (dto.getId() != null) {
            syncProfileMapper.updateById(entity);
        } else {
            syncProfileMapper.insert(entity);
        }
        DataSyncProfileVO result = toSyncVO(syncProfileMapper.selectById(entity.getId()));
        log.info("[profile] saveSyncProfile success");
        return Result.success(result);
    }

    @DeleteMapping("/sync/{id}")
    public Result<Void> deleteSyncProfile(@PathVariable Long id) {
        log.info("[profile] deleteSyncProfile id={}", id);
        syncProfileMapper.deleteById(id);
        log.info("[profile] deleteSyncProfile success");
        return Result.success();
    }

    // ─── Data Transfer Profile ──────────────────────────────────

    @GetMapping("/transfer")
    public Result<List<DataTransferProfileVO>> listTransferProfiles() {
        log.info("[profile] listTransferProfiles");
        List<DataTransferProfile> list = transferProfileMapper.selectList(
                new LambdaQueryWrapper<DataTransferProfile>().orderByDesc(DataTransferProfile::getCreateTime));
        List<DataTransferProfileVO> result = list.stream().map(this::toTransferVO).collect(Collectors.toList());
        log.info("[profile] listTransferProfiles success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/transfer")
    public Result<DataTransferProfileVO> saveTransferProfile(@Valid @RequestBody DataTransferProfileDTO dto) {
        log.info("[profile] saveTransferProfile id={} name={}", dto.getId(), dto.getName());
        DataTransferProfile entity = new DataTransferProfile();
        BeanUtils.copyProperties(dto, entity);
        if (dto.getId() != null) {
            transferProfileMapper.updateById(entity);
        } else {
            transferProfileMapper.insert(entity);
        }
        DataTransferProfileVO result = toTransferVO(transferProfileMapper.selectById(entity.getId()));
        log.info("[profile] saveTransferProfile success");
        return Result.success(result);
    }

    @DeleteMapping("/transfer/{id}")
    public Result<Void> deleteTransferProfile(@PathVariable Long id) {
        log.info("[profile] deleteTransferProfile id={}", id);
        transferProfileMapper.deleteById(id);
        log.info("[profile] deleteTransferProfile success");
        return Result.success();
    }

    // ─── Converters ────────────────────────────────────────────

    private DataSyncProfileVO toSyncVO(DataSyncProfile e) {
        DataSyncProfileVO vo = new DataSyncProfileVO();
        BeanUtils.copyProperties(e, vo);
        if (e.getTableNames() != null) {
            try { vo.setTableNames(objectMapper.readValue(e.getTableNames(), new TypeReference<>() {})); }
            catch (JsonProcessingException ex) { vo.setTableNames(List.of()); }
        }
        return vo;
    }

    private DataTransferProfileVO toTransferVO(DataTransferProfile e) {
        DataTransferProfileVO vo = new DataTransferProfileVO();
        BeanUtils.copyProperties(e, vo);
        return vo;
    }
}
