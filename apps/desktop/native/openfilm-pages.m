// OpenFilm Pages: the app's own Chromium started a second time, without a Dock icon, to draw an export's pages in windows
// no one sees (src/pages.cjs). A program of its own for two things Electron does not offer: to say what it is before
// macOS knows it, and to read the picture a window hands over (an IOSurface) into memory the encoder reads too.
//
// It stands beside the app's own program in Contents/MacOS and runs the same Electron Framework (native/pages.mjs).
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#import <IOSurface/IOSurface.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <unistd.h>

// As much of Node-API as is used here. Its binary interface does not change, and the framework has it.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
typedef struct {
  int version;
  unsigned flags;
  const char *file;
  napi_value (*start)(napi_env, napi_value);
  const char *name;
  void *unused[5];
} napi_module;
#define NODE_API(X) \
  X(get_cb_info, napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **) \
  X(get_buffer_info, napi_env, napi_value, void **, size_t *) \
  X(create_buffer, napi_env, size_t, void **, napi_value *) \
  X(create_function, napi_env, const char *, size_t, napi_callback, void *, napi_value *) \
  X(set_named_property, napi_env, napi_value, const char *, napi_value) \
  X(get_value_double, napi_env, napi_value, double *) \
  X(get_value_string_utf8, napi_env, napi_value, char *, size_t, size_t *) \
  X(get_boolean, napi_env, _Bool, napi_value *) \
  X(throw_error, napi_env, const char *, const char *)
#define DECLARE(name, ...) static int (*name)(__VA_ARGS__);
NODE_API(DECLARE)

static double number(napi_env env, napi_value value) {
  double n = 0;
  get_value_double(env, value, &n);
  return n;
}
static napi_value fail(napi_env env, const char *why) {
  throw_error(env, NULL, why);
  return NULL;
}
/// The surface a window handed over: Electron gives its pointer in a buffer.
static IOSurfaceRef surface(napi_env env, napi_value value) {
  void *data = NULL;
  size_t bytes = 0;
  return get_buffer_info(env, value, &data, &bytes) == 0 && bytes >= sizeof(IOSurfaceRef) ? *(IOSurfaceRef *)data : NULL;
}

enum { ROOMS = 64 };
static struct { uint8_t *at; size_t bytes; } rooms[ROOMS];

/// room(index, name, bytes): shared memory of this name made here, in place of what `index` had; no bytes only lets that go.
static napi_value Room(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3];
  get_cb_info(env, info, &count, args, NULL, NULL);
  int index = number(env, args[0]);
  char name[64] = { 0 };
  get_value_string_utf8(env, args[1], name, sizeof name, NULL);
  size_t bytes = number(env, args[2]);
  if (index < 0 || index >= ROOMS) return fail(env, "no such room");
  if (rooms[index].at) munmap(rooms[index].at, rooms[index].bytes);
  rooms[index].at = NULL;
  if (!bytes) return NULL;
  int file = shm_open(name, O_CREAT | O_EXCL | O_RDWR, 0600);
  if (file < 0) return fail(env, "no shared memory");
  void *at = ftruncate(file, bytes) == 0 ? mmap(NULL, bytes, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0) : MAP_FAILED;
  close(file);
  if (at == MAP_FAILED) {
    shm_unlink(name);
    return fail(env, "no shared memory");
  }
  rooms[index].at = at;
  rooms[index].bytes = bytes;
  return NULL;
}

/// forget(name): for memory whose reader never came. It forgets the name itself once it has the memory.
static napi_value Forget(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value args[1];
  get_cb_info(env, info, &count, args, NULL, NULL);
  char name[64] = { 0 };
  get_value_string_utf8(env, args[0], name, sizeof name, NULL);
  shm_unlink(name);
  return NULL;
}

/// marked(surface, cell, cells): whether the mark of pages-mark.cjs is in the picture's corner: magenta, green, and so on.
static napi_value Marked(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3];
  get_cb_info(env, info, &count, args, NULL, NULL);
  IOSurfaceRef picture = surface(env, args[0]);
  size_t cell = number(env, args[1]), cells = number(env, args[2]);
  if (!picture || IOSurfaceGetWidth(picture) < cell * cells || IOSurfaceGetHeight(picture) < cell) return fail(env, "no picture");
  if (IOSurfaceLock(picture, kIOSurfaceLockReadOnly, NULL) != kIOReturnSuccess) return fail(env, "the picture cannot be read");
  const uint8_t *row = (const uint8_t *)IOSurfaceGetBaseAddress(picture) + cell / 2 * IOSurfaceGetBytesPerRow(picture);
  _Bool found = 1;
  for (size_t i = 0; found && i < cells; i++) {
    const uint8_t *bgra = row + (i * cell + cell / 2) * 4;
    found = i & 1 ? bgra[0] < 8 && bgra[1] > 247 && bgra[2] < 8 : bgra[0] > 247 && bgra[1] < 8 && bgra[2] > 247;
  }
  IOSurfaceUnlock(picture, kIOSurfaceLockReadOnly, NULL);
  napi_value value;
  get_boolean(env, found, &value);
  return value;
}

/// The picture's rows, `stride` bytes apart, or why not.
static const char *rows(IOSurfaceRef picture, uint8_t *to, size_t stride) {
  if (IOSurfaceLock(picture, kIOSurfaceLockReadOnly, NULL) != kIOReturnSuccess) return "the picture cannot be read";
  const uint8_t *from = IOSurfaceGetBaseAddress(picture);
  size_t step = IOSurfaceGetBytesPerRow(picture), wide = IOSurfaceGetWidth(picture) * 4, high = IOSurfaceGetHeight(picture);
  if (step == stride) memcpy(to, from, step * high);
  else for (size_t y = 0; y < high; y++) memcpy(to + y * stride, from + y * step, wide);
  IOSurfaceUnlock(picture, kIOSurfaceLockReadOnly, NULL);
  return NULL;
}

/// copy(surface, width, height, room, offset, stride): the picture to that place in the room.
static napi_value Copy(napi_env env, napi_callback_info info) {
  size_t count = 6;
  napi_value args[6];
  get_cb_info(env, info, &count, args, NULL, NULL);
  IOSurfaceRef picture = surface(env, args[0]);
  size_t width = number(env, args[1]), height = number(env, args[2]);
  if (!picture || IOSurfaceGetWidth(picture) != width || IOSurfaceGetHeight(picture) != height) return fail(env, "a picture of another size");
  int index = number(env, args[3]);
  size_t offset = number(env, args[4]), stride = number(env, args[5]);
  if (index < 0 || index >= ROOMS || !rooms[index].at || stride < width * 4 || offset + stride * height > rooms[index].bytes) return fail(env, "no such place");
  const char *why = rows(picture, rooms[index].at + offset, stride);
  return why ? fail(env, why) : NULL;
}

/// bytes(surface, width, height): the picture as a buffer of the program's own.
static napi_value Bytes(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3];
  get_cb_info(env, info, &count, args, NULL, NULL);
  IOSurfaceRef picture = surface(env, args[0]);
  size_t width = number(env, args[1]), height = number(env, args[2]);
  if (!picture || IOSurfaceGetWidth(picture) != width || IOSurfaceGetHeight(picture) != height) return fail(env, "a picture of another size");
  void *to = NULL;
  napi_value value = NULL;
  if (create_buffer(env, width * height * 4, &to, &value) != 0) return fail(env, "no memory for the picture");
  const char *why = rows(picture, to, width * 4);
  return why ? fail(env, why) : value;
}

static napi_value start(napi_env env, napi_value exports) {
  const struct { const char *name; napi_callback call; } all[] = {
    { "room", Room }, { "forget", Forget }, { "marked", Marked }, { "copy", Copy }, { "bytes", Bytes },
  };
  for (size_t i = 0; i < sizeof all / sizeof *all; i++) {
    napi_value function;
    create_function(env, all[i].name, strlen(all[i].name), all[i].call, NULL, &function);
    set_named_property(env, exports, all[i].name, function);
  }
  return exports;
}
static napi_module module = { 1, 0, "openfilm-pages", start, "openfilm_pages", { NULL } };

extern int sandbox_check(pid_t, const char *, int, ...);

int main(int argc, char *argv[]) {
  // Inside an agent's sandbox Chromium cannot start, and macOS would tell the person that it quit unexpectedly.
  if (sandbox_check(getpid(), NULL, 0)) return 4;
  void *chromium;
  @autoreleasepool {
    // What macOS knows a program by, it reads when the program first speaks to it: here, before Electron does. No Dock icon,
    // not for a moment, and a name of its own, or a link to the app could be handed to these windows. Electron finds the
    // programs of its pages by the app's own name, so that is put back.
    NSBundle *app = NSBundle.mainBundle;
    NSMutableDictionary *says = (NSMutableDictionary *)app.infoDictionary;
    NSString *own = app.bundleIdentifier ?: @"dev.openfilm";
    says[@"LSUIElement"] = @YES;
    says[@"CFBundleIdentifier"] = [own stringByAppendingString:@".pages"];
    ProcessSerialNumber number;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    GetCurrentProcess(&number);
#pragma clang diagnostic pop
    says[@"CFBundleIdentifier"] = own;
    NSString *framework = [app.privateFrameworksPath stringByAppendingPathComponent:@"Electron Framework.framework/Electron Framework"];
    chromium = dlopen(framework.fileSystemRepresentation, RTLD_NOW | RTLD_GLOBAL);
  }
  if (!chromium) {
    fprintf(stderr, "OpenFilm Pages: %s\n", dlerror());
    return 3;
  }
#define FIND(name, ...) if (!(*(void **)&name = dlsym(chromium, "napi_" #name))) { fprintf(stderr, "OpenFilm Pages: no napi_" #name "\n"); return 3; }
  NODE_API(FIND)
  void (*add)(napi_module *) = dlsym(chromium, "napi_module_register");
  int (*run)(int, char **) = dlsym(chromium, "ElectronMain");
  if (!add || !run) {
    fprintf(stderr, "OpenFilm Pages: another Electron\n");
    return 3;
  }
  add(&module);
  return run(argc, argv);
}
