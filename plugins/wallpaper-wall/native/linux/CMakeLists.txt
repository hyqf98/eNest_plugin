cmake_minimum_required(VERSION 3.16)
project(wallpaper-host CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(PkgConfig REQUIRED)
pkg_check_modules(GTK REQUIRED IMPORTED_TARGET gtk+-3.0)
pkg_check_modules(WEBKIT REQUIRED IMPORTED_TARGET webkit2gtk-4.1)
pkg_check_modules(JSON REQUIRED IMPORTED_TARGET json-glib-1.0)
pkg_check_modules(LAYER_SHELL IMPORTED_TARGET gtk-layer-shell-0)
# GDK 的 X11 专用接口（GDK_IS_X11_DISPLAY、GDK_WINDOW_TYPE_DESKTOP）在 gdk/gdkx.h 里，
# gtk/gtk.h 不会带进来。新版 GTK 收紧头文件后必须显式包含，且只在有 X11 后端时启用；
# 纯 Wayland 构建走 gtk-layer-shell 分支。
pkg_check_modules(X11 IMPORTED_TARGET x11)

add_executable(wallpaper-host main.cpp)
target_compile_options(wallpaper-host PRIVATE -Wall -Wextra)
target_link_libraries(wallpaper-host PRIVATE PkgConfig::GTK PkgConfig::WEBKIT PkgConfig::JSON)
if(X11_FOUND)
  target_compile_definitions(wallpaper-host PRIVATE HAVE_GDK_X11=1)
  target_link_libraries(wallpaper-host PRIVATE PkgConfig::X11)
endif()
if(LAYER_SHELL_FOUND)
  target_compile_definitions(wallpaper-host PRIVATE HAVE_GTK_LAYER_SHELL=1)
  target_link_libraries(wallpaper-host PRIVATE PkgConfig::LAYER_SHELL)
endif()
