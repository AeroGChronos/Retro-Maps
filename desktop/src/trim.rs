//! Linux (glibc): give memory freed after tiling back to the system. Tiling decodes a whole scan (up to a few
//! hundred MB) on worker threads; glibc keeps freed blocks in per-thread arenas, so without this the app process
//! would stay that much larger after the first sheet. `malloc_trim` is a plain glibc call with no pointers.
#![allow(unsafe_code)]

#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub fn release_free_memory() {
    extern "C" {
        fn malloc_trim(pad: usize) -> i32;
    }
    // SAFETY: malloc_trim takes a size and only returns unused heap pages to the kernel.
    unsafe {
        malloc_trim(0);
    }
}

#[cfg(not(all(target_os = "linux", target_env = "gnu")))]
pub fn release_free_memory() {}
