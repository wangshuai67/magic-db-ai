package com.magicsqlai.service;

import com.magicsqlai.entity.SysUser;
import com.magicsqlai.dto.LocalAccountSetupDTO;
import com.magicsqlai.dto.LocalLoginDTO;
import com.magicsqlai.dto.LocalPasswordUpdateDTO;
import com.magicsqlai.vo.LocalAuthSessionVO;
import com.magicsqlai.vo.LocalAuthStatusVO;

import java.util.List;

public interface SysUserService {
    LocalAuthStatusVO getLocalAuthStatus();
    LocalAuthSessionVO setupLocalAdmin(LocalAccountSetupDTO dto);
    LocalAuthSessionVO loginLocal(LocalLoginDTO dto);
    LocalAuthSessionVO getDefaultLocalSession();
    LocalAuthSessionVO updateLocalPassword(LocalPasswordUpdateDTO dto);
    SysUser register(String username, String password, String nickname);
    SysUser login(String username, String password);
    SysUser getById(Long id);
    List<SysUser> list();
    void update(SysUser user);
    void delete(Long id);
}
