package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SshProfileDTO;
import com.magicsqlai.service.SshProfileService;
import com.magicsqlai.vo.SshProfileVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/ssh-profile")
@RequiredArgsConstructor
public class SshProfileController {

    private final SshProfileService sshProfileService;

    @PostMapping
    public Result<SshProfileVO> create(@Valid @RequestBody SshProfileDTO dto) {
        log.info("[ssh-profile] create name={} host={}", dto.getName(), dto.getHost());
        SshProfileVO result = sshProfileService.create(dto);
        log.info("[ssh-profile] create success id={}", result.getId());
        return Result.success(result);
    }

    @PutMapping("/{id}")
    public Result<SshProfileVO> update(@PathVariable Long id, @Valid @RequestBody SshProfileDTO dto) {
        log.info("[ssh-profile] update id={} name={}", id, dto.getName());
        SshProfileVO result = sshProfileService.update(id, dto);
        log.info("[ssh-profile] update success");
        return Result.success(result);
    }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[ssh-profile] delete id={}", id);
        sshProfileService.delete(id);
        log.info("[ssh-profile] delete success");
        return Result.success();
    }

    // 列表查询：GET /api/ssh-profile/list（基路径只有 POST，勿从基路径 GET）
    @GetMapping("/list")
    public Result<List<SshProfileVO>> listAll() {
        log.info("[ssh-profile] listAll");
        List<SshProfileVO> result = sshProfileService.listAll();
        log.info("[ssh-profile] listAll resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/{id}")
    public Result<SshProfileVO> getDetail(@PathVariable Long id) {
        log.info("[ssh-profile] getDetail id={}", id);
        SshProfileVO result = sshProfileService.getDetail(id);
        log.info("[ssh-profile] getDetail success");
        return Result.success(result);
    }
}
