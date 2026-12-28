// The two steps of the piano model for which TensorFlow.js has only a slow way on the processor, with vector instructions.
// Built by scripts/build-kernels.sh into src/hear/kernels.wasm. No library is needed.
#include <wasm_simd128.h>

#define HEADS 8
#define HEAD 32 // numbers in each head
#define ROW (HEADS * HEAD)
#define MOST 256 // rows in a group
#define WIDE 8 // columns that are worked on at once

typedef v128_t f4;
#define load wasm_v128_load
#define store wasm_v128_store
#define all wasm_f32x4_splat
#define add wasm_f32x4_add
#define mul wasm_f32x4_mul

// What JavaScript fills in and reads: three tables of one group (or a stretch of numbers), and the result.
static float in[3][MOST * ROW] __attribute__((aligned(16)));
static float out[MOST * ROW] __attribute__((aligned(16)));
static float columns[(MOST + WIDE) * MOST] __attribute__((aligned(16)));
static float share[MOST * (MOST + WIDE)] __attribute__((aligned(16)));

__attribute__((export_name("input"))) float *input(int i) { return in[i]; }
__attribute__((export_name("output"))) float *output(void) { return out; }
__attribute__((export_name("most"))) int most(void) { return MOST; }

/** e to the power of x (Cephes): right to about one part in ten million. */
static inline f4 power(f4 x) {
  x = wasm_f32x4_max(wasm_f32x4_min(x, all(88.0f)), all(-87.0f));
  f4 n = wasm_f32x4_nearest(mul(x, all(1.44269504088896341f)));
  x = wasm_f32x4_sub(x, mul(n, all(0.693359375f)));
  x = wasm_f32x4_sub(x, mul(n, all(-2.12194440e-4f)));
  f4 y = all(1.9875691500e-4f);
  y = add(mul(y, x), all(1.3981999507e-3f));
  y = add(mul(y, x), all(8.3334519073e-3f));
  y = add(mul(y, x), all(4.1665795894e-2f));
  y = add(mul(y, x), all(1.6666665459e-1f));
  y = add(mul(y, x), all(5.0000001201e-1f));
  y = add(add(mul(mul(y, x), x), x), all(1.0f));
  return mul(y, wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23));
}

/** a (rows x depth) times b, whose columns lie packed: WIDE of them, one step of the depth after the other. */
static void product(const float *a, int step, int rows, int depth, const float *b, int width, float *to, int stride) {
  for (int c = 0; c < width; c += WIDE, b += depth * WIDE) {
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
      const float *x = a + r * step;
      f4 s[4][2];
      for (int i = 0; i < 4; i++) s[i][0] = s[i][1] = all(0);
      for (int d = 0; d < depth; d++) {
        f4 p = load(b + d * WIDE), q = load(b + d * WIDE + 4);
#define LINE(i) { f4 v = wasm_v128_load32_splat(x + i * step + d); s[i][0] = add(s[i][0], mul(v, p)); s[i][1] = add(s[i][1], mul(v, q)); }
        LINE(0) LINE(1) LINE(2) LINE(3)
      }
      for (int i = 0; i < 4; i++) { store(to + (r + i) * stride + c, s[i][0]); store(to + (r + i) * stride + c + 4, s[i][1]); }
    }
    for (; r < rows; r++) {
      const float *x = a + r * step;
      f4 s = all(0), t = all(0);
      for (int d = 0; d < depth; d++) {
        f4 v = wasm_v128_load32_splat(x + d);
        s = add(s, mul(v, load(b + d * WIDE)));
        t = add(t, mul(v, load(b + d * WIDE + 4)));
      }
      store(to + r * stride + c, s);
      store(to + r * stride + c + 4, t);
    }
  }
}

/** Each row of a group looks at all of them: softmax(q k' / sqrt(HEAD)) v, for each head. in = q, k, v. */
__attribute__((export_name("attend"))) void attend(int size) {
  const int wide = (size + WIDE - 1) / WIDE * WIDE;
  const f4 scale = all(0.17677669529663687f);
  for (int h = 0; h < HEADS; h++) {
    const float *q = in[0] + h * HEAD, *k = in[1] + h * HEAD, *v = in[2] + h * HEAD;
    for (int c = 0; c < wide; c += WIDE)
      for (int d = 0; d < HEAD; d++)
        for (int i = 0; i < WIDE; i++) columns[c * HEAD + d * WIDE + i] = c + i < size ? k[(c + i) * ROW + d] : 0;
    product(q, ROW, size, HEAD, columns, wide, share, wide);
    for (int r = 0; r < size; r++) {
      float *row = share + r * wide;
      for (int c = size; c < wide; c++) row[c] = -1e30f;
      f4 top = all(-1e30f);
      for (int c = 0; c < wide; c += 4) top = wasm_f32x4_max(top, load(row + c));
      top = wasm_f32x4_max(top, wasm_i32x4_shuffle(top, top, 2, 3, 0, 1));
      top = wasm_f32x4_max(top, wasm_i32x4_shuffle(top, top, 1, 0, 3, 2));
      f4 sum = all(0);
      for (int c = 0; c < wide; c += 4) {
        f4 y = power(mul(wasm_f32x4_sub(load(row + c), top), scale));
        store(row + c, y);
        sum = add(sum, y);
      }
      float total = wasm_f32x4_extract_lane(sum, 0) + wasm_f32x4_extract_lane(sum, 1) + wasm_f32x4_extract_lane(sum, 2) + wasm_f32x4_extract_lane(sum, 3);
      f4 part = all(1 / total);
      for (int c = 0; c < wide; c += 4) store(row + c, mul(load(row + c), part));
    }
    for (int c = 0; c < HEAD; c += WIDE)
      for (int d = 0; d < size; d++) {
        store(columns + c * size + d * WIDE, load(v + d * ROW + c));
        store(columns + c * size + d * WIDE + 4, load(v + d * ROW + c + 4));
      }
    product(share, wide, size, size, columns, HEAD, out + h * HEAD, ROW);
  }
}

/** x times the share of a bell curve that lies below x (GELU), for count numbers of in[0]; with the erf of TensorFlow.js. */
__attribute__((export_name("gelu"))) void gelu(int count) {
  for (int i = 0; i < count; i += 4) {
    f4 x = load(in[0] + i);
    f4 z = mul(x, all(0.70710678118654752f));
    f4 a = wasm_f32x4_abs(z);
    f4 t = wasm_f32x4_div(all(1), add(all(1), mul(a, all(0.3275911f))));
    f4 y = all(1.061405429f);
    y = add(mul(y, t), all(-1.453152027f));
    y = add(mul(y, t), all(1.421413741f));
    y = add(mul(y, t), all(-0.284496736f));
    y = add(mul(y, t), all(0.254829592f));
    y = wasm_f32x4_sub(all(1), mul(mul(y, t), power(wasm_f32x4_neg(mul(a, a)))));
    y = wasm_v128_or(wasm_v128_and(z, wasm_f32x4_const_splat(-0.0f)), y); // the sign of x
    store(out + i, mul(x, mul(add(y, all(1)), all(0.5f))));
  }
}
