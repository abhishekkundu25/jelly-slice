//! Memory for `Vec` in the instance of the module that cuts. Everything a cut allocates lives until the next one
//! starts, so handing out memory is one addition and nothing is ever given back.
//!
//! The instance that simulates never allocates: there, TypeScript lays out the same memory by itself.

use core::alloc::{GlobalAlloc, Layout};
use core::arch::wasm32::{memory_grow, memory_size};
use core::ptr::addr_of;

const PAGE: usize = 65536;

unsafe extern "C" {
    static __heap_base: u8;
}

static mut TOP: usize = 0;

struct Arena;

#[global_allocator]
static ARENA: Arena = Arena;

pub unsafe fn take(size: usize, align: usize) -> *mut u8 {
    unsafe {
        let start = (TOP + align - 1) & !(align - 1);
        TOP = start + size;
        let have = memory_size(0) * PAGE;
        if TOP > have {
            // Growing is slow and makes TypeScript renew its views, so take plenty.
            memory_grow(0, (TOP + TOP / 2 - have).div_ceil(PAGE));
        }
        start as *mut u8
    }
}

unsafe impl GlobalAlloc for Arena {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        unsafe { take(layout.size(), layout.align()) }
    }

    unsafe fn dealloc(&self, _: *mut u8, _: Layout) {}

    unsafe fn realloc(&self, old: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        unsafe {
            if old as usize + layout.size() == TOP {
                TOP = old as usize;
                return take(size, layout.align());
            }
            let new = take(size, layout.align());
            core::ptr::copy_nonoverlapping(old, new, layout.size().min(size));
            new
        }
    }
}

/// Forgets everything that was allocated.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn clear_arena() {
    unsafe { TOP = addr_of!(__heap_base) as usize }
}

/// Room for something that TypeScript wants to hand over.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn take_arena(size: usize) -> *mut u8 {
    unsafe { take(size, 16) }
}
