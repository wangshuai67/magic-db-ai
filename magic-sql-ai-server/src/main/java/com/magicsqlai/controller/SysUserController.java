package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.LocalAccountSetupDTO;
import com.magicsqlai.dto.LocalLoginDTO;
import com.magicsqlai.dto.LocalPasswordUpdateDTO;
import com.magicsqlai.entity.SysUser;
import com.magicsqlai.service.SysUserService;
import com.magicsqlai.vo.LocalAuthSessionVO;
import com.magicsqlai.vo.LocalAuthStatusVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
public class SysUserController {

    private final SysUserService sysUserService;

    @GetMapping("/bootstrap")
    public Result<LocalAuthStatusVO> bootstrap() {
        return Result.success(sysUserService.getLocalAuthStatus());
    }

    @PostMapping("/setup")
    public Result<LocalAuthSessionVO> setup(@RequestBody LocalAccountSetupDTO dto) {
        log.info("[user] setup local account username={}", dto != null ? dto.getUsername() : null);
        return Result.success(sysUserService.setupLocalAdmin(dto));
    }

    @PostMapping("/login")
    public Result<LocalAuthSessionVO> login(@RequestBody LocalLoginDTO dto) {
        log.info("[user] local login username={}", dto != null ? dto.getUsername() : null);
        return Result.success(sysUserService.loginLocal(dto));
    }

    @PostMapping(value = "/login", consumes = "application/x-www-form-urlencoded")
    public Result<SysUser> loginForm(@RequestParam String username,
                                     @RequestParam String password) {
        log.info("[user] login username={}", username);
        SysUser result = sysUserService.login(username, password);
        log.info("[user] login success id={}", result.getId());
        return Result.success(result);
    }

    @GetMapping("/me")
    public Result<LocalAuthSessionVO> me() {
        return Result.success(sysUserService.getDefaultLocalSession());
    }

    @PostMapping("/password")
    public Result<LocalAuthSessionVO> updatePassword(@RequestBody LocalPasswordUpdateDTO dto) {
        return Result.success(sysUserService.updateLocalPassword(dto));
    }

    @PostMapping("/register")
    public Result<SysUser> register(@RequestParam String username,
                                     @RequestParam String password,
                                     @RequestParam(required = false) String nickname) {
        log.info("[user] register username={} nickname={}", username, nickname);
        SysUser result = sysUserService.register(username, password, nickname);
        log.info("[user] register success id={}", result.getId());
        return Result.success(result);
    }

    @GetMapping("/list")
    public Result<List<SysUser>> list() {
        log.info("[user] list");
        List<SysUser> result = sysUserService.list();
        log.info("[user] list success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/{id:\\d+}")
    public Result<SysUser> getById(@PathVariable Long id) {
        log.info("[user] getById id={}", id);
        SysUser result = sysUserService.getById(id);
        log.info("[user] getById success");
        return Result.success(result);
    }

    @DeleteMapping("/{id:\\d+}")
    public Result<Void> delete(@PathVariable Long id) {
        log.info("[user] delete id={}", id);
        sysUserService.delete(id);
        log.info("[user] delete success");
        return Result.success();
    }
}
