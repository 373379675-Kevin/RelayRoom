// Native pixel grids. All shapes snap to full pixels, including the diagonal edges.
function pencil(canvas, width, height) {
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')
  g.imageSmoothingEnabled = false
  function rect(x, y, w, h, color) {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  function dot(x, y, color) {
    rect(x, y, 1, 1, color)
  }
  function line(x, y, u, v, color) {
    const n = Math.max(1, Math.abs(u - x), Math.abs(v - y))
    for (let i = 0; i <= n; i++)
      dot(x + Math.round(((u - x) * i) / n), y + Math.round(((v - y) * i) / n), color)
  }
  function round(x, y, w, h, r, color) {
    rect(x + r, y, w - 2 * r, h, color)
    for (let i = 0; i < r; i++) {
      rect(x + i, y + r - i, 1, h - 2 * (r - i), color)
      rect(x + w - i - 1, y + r - i, 1, h - 2 * (r - i), color)
    }
  }
  function oval(x, y, rx, ry, color) {
    for (let i = -ry; i <= ry; i++) {
      const spread = Math.floor(rx * Math.sqrt(1 - (i * i) / (ry + 0.2) ** 2))
      rect(x - spread, y + i, 2 * spread + 1, 1, color)
    }
  }
  function at(x, y, flipped, fn) {
    g.save()
    g.translate(x, y)
    if (flipped) g.scale(-1, 1)
    fn()
    g.restore()
  }
  return { rect, dot, line, round, oval, at }
}

// Backdrop, jacket, shadow, trim and four shades of hair, from outline to shine.
const people = [
  ['#dedfff', '#8474e3', '#544da7', '#bcb9ff', '#292940', '#373a59', '#4a5274', '#6a7698'],
  ['#ffebbb', '#f4ad43', '#bb6645', '#ffe9a1', '#623744', '#914e39', '#bb693f', '#e99552'],
  ['#c7f0de', '#41bdab', '#29758a', '#a1f6d6', '#233548', '#254f5b', '#33707a', '#53979a'],
  ['#ffdbec', '#e780ac', '#a84379', '#ffc0d2', '#452841', '#663b59', '#915275', '#b5688c'],
  ['#cde6ff', '#527dcb', '#334d86', '#94d8fc', '#3d3b57', '#767389', '#b6b8c3', '#e1e4ef'],
  ['#fae1c6', '#df8057', '#9b4651', '#ffca8b', '#322845', '#41345e', '#57437a', '#8265a1'],
  ['#ffe2cf', '#dd6261', '#993964', '#ffa27f', '#532945', '#8e354c', '#b65054', '#df7159'],
  ['#e7dbff', '#9a70d2', '#5c397f', '#ebbcfa', '#302140', '#412c51', '#604375', '#8b5da0'],
]
const pick = (n) => (Number.isInteger(n) && people[n] ? n : 0)

function portrait(p, index) {
  const { rect: r, round: b, oval: o, line: l, dot: d } = p
  const [, jacket, fold, trim, ink, hair, mid, shine] = people[index]
  const [skin, shade, blush] =
    index === 4 || index === 7
      ? ['#c48262', '#98545a', '#b95e53']
      : index === 2 || index === 5
        ? ['#f5b57f', '#c67761', '#eb8268']
        : ['#ffdab3', '#ea9a7b', '#fa998a']
  const long = index === 3 || index === 5 || index === 7
  const bun = index === 1
  const phones = index === 2 || index === 6

  // Silhouette, back hair and shoulders.
  if (long) {
    b(3, 9, 25, 21, 4, ink)
    b(4, 10, 23, 19, 3, hair)
    r(2, 21, 2, 5, ink)
    r(27, 20, 2, 6, ink)
    r(5, 19, 2, 7, mid)
    r(26, 17, 1, 7, mid)
  }
  if (bun) {
    o(8, 6, 6, 5, ink)
    o(8, 6, 5, 4, mid)
    r(6, 3, 4, 1, shine)
    l(5, 11, 12, 4, ink)
    l(6, 11, 12, 5, trim)
    b(2, 11, 7, 14, 3, ink)
    b(3, 12, 5, 12, 2, mid)
    r(1, 20, 3, 3, ink)
    r(2, 20, 2, 2, hair)
  }
  b(4, 5, 24, 17, 5, ink)
  b(6, 3, 20, 12, 4, ink)
  r(11, 2, 9, 2, ink)
  b(5, 6, 22, 15, 4, hair)
  b(7, 4, 18, 10, 3, mid)
  r(11, 3, 9, 2, mid)
  b(6, 26, 21, 13, 5, ink)
  b(7, 27, 19, 12, 4, fold)
  b(9, 27, 15, 10, 2, jacket)
  r(13, 25, 8, 4, ink)
  r(14, 24, 6, 4, shade)
  r(10, 28, 3, 1, trim)
  r(8, 30, 2, 1, trim)
  r(22, 28, 2, 1, trim)
  if (index === 0 || index === 4) {
    l(13, 27, 17, 31, '#fffbef')
    l(20, 27, 17, 31, '#fffbef')
    l(13, 28, 16, 31, '#dddff7')
    l(20, 28, 18, 31, '#dddff7')
    r(16, 29, 2, 2, ink)
    r(17, 31, 1, 3, ink)
  } else {
    l(12, 26, 16, 30, fold)
    l(21, 26, 17, 30, fold)
    l(12, 27, 16, 31, trim)
    l(21, 27, 17, 31, trim)
    r(13, 30, 1, 2, '#fff4dd')
    r(20, 30, 1, 2, '#fff4dd')
  }

  // Face. The gaze is slightly to the right, toward the computer.
  b(7, 9, 20, 17, 5, ink)
  r(13, 25, 8, 2, ink)
  b(8, 10, 18, 15, 4, shade)
  r(13, 24, 8, 2, shade)
  b(9, 10, 17, 14, 4, skin)
  r(14, 23, 8, 2, skin)
  b(5, 16, 5, 6, 2, ink)
  b(6, 17, 4, 4, 1, shade)
  r(6, 18, 2, 1, skin)
  r(9, 13, 1, 6, shade)
  r(9, 11, 16, 2, shade)
  l(11, 15, 14, 14, hair)
  l(21, 14, 23, 14, hair)
  for (const x of [13, 22]) {
    r(x, 17, 2, 3, '#392a40')
    d(x, 17, '#fff4cc')
    if (long || bun) d(x + (x > 16 ? 2 : -1), 17, ink)
  }
  r(10, 20, 3, 1, blush)
  r(23, 20, 2, 1, blush)
  r(17, 22, 2, 1, '#9d5253')
  if (index % 2) d(19, 21, '#9d5253')

  // Bangs, sideburns and hair glints.
  if (long || bun) {
    b(6, 6, 20, 6, 2, mid)
    b(5, 8, 7, 8, 2, hair)
    for (let j = 0; j < 6; j++) {
      r(7 + j, 10 - j, 9, 6, ink)
      r(7 + j, 9 - j, 9, 6, mid)
    }
    for (let j = 0; j < 4; j++) {
      r(20 + j, 8 + j, 4, 4, ink)
      r(20 + j, 7 + j, 4, 4, mid)
    }
    r(9, 14, 2, 3, hair)
    r(10, 16, 1, 2, ink)
    r(8, 10, 3, 1, shine)
    r(10, 8, 4, 2, shine)
    d(12, 8, mid)
    r(15, 6, 2, 2, shine)
    r(22, 8, 2, 1, shine)
  } else {
    b(6, 6, 20, 7, 2, hair)
    r(5, 7, 2, 3, ink)
    r(3, 9, 3, 1, ink)
    r(4, 10, 3, 2, hair)
    r(8, 3, 3, 2, ink)
    r(9, 4, 6, 3, mid)
    r(20, 2, 3, 2, ink)
    r(20, 4, 3, 3, mid)
    r(22, 4, 4, 1, ink)
    r(24, 5, 3, 2, ink)
    r(22, 6, 3, 3, mid)
    for (const [x, y, w] of [
      [8, 10, 4],
      [11, 9, 3],
      [15, 9, 3],
      [18, 8, 3],
      [22, 9, 3],
    ]) {
      r(x, y, w, 5, ink)
      r(x, y - 1, w, 5, hair)
      d(x, y + 5, ink)
      d(x, y + 4, hair)
    }
    r(8, 13, 2, 4, hair)
    r(9, 12, 1, 4, ink)
    r(6, 8, 4, 1, mid)
    r(10, 6, 6, 2, mid)
    r(14, 8, 3, 1, mid)
    r(9, 7, 3, 1, shine)
    r(13, 6, 2, 1, shine)
    d(17, 7, shine)
    r(20, 5, 2, 1, shine)
  }
  if (index === 0 || index === 7) {
    const rim = '#3a334b'
    for (const x of [10, 19]) {
      r(x + 1, 15, 5, 1, rim)
      r(x, 16, 1, 4, rim)
      r(x + 6, 16, 1, 4, rim)
      r(x + 1, 20, 5, 1, rim)
      d(x + 1, 16, '#fff9ef')
    }
    r(17, 17, 2, 1, rim)
    r(7, 16, 3, 1, rim)
  }
  if (phones) {
    // The headset traces the outer hairline.
    l(4, 9, 11, 2, ink)
    l(5, 10, 12, 3, trim)
    l(6, 10, 13, 3, jacket)
    r(4, 10, 1, 6, ink)
    r(5, 10, 1, 6, trim)
    r(6, 10, 1, 6, jacket)
    r(10, 3, 8, 1, trim)
    r(12, 2, 6, 1, ink)
    b(3, 13, 7, 9, 2, ink)
    b(4, 14, 5, 7, 2, jacket)
    r(4, 16, 2, 3, trim)
    r(8, 15, 1, 5, fold)
    r(26, 14, 1, 5, trim)
  }
  if (index === 3 || index === 5) {
    const clip = index === 3 ? '#ffb6cd' : '#ffd775'
    r(7, 10, 6, 2, ink)
    r(9, 8, 2, 6, ink)
    r(7, 10, 5, 1, clip)
    r(9, 8, 1, 5, clip)
    d(9, 10, '#fff8bd')
    d(13, 8, clip)
    d(7, 13, clip)
  }
  if (bun) {
    r(6, 11, 1, 3, trim)
    r(8, 10, 1, 3, trim)
    d(7, 21, '#fff39b')
  }
}

export function drawAvatar(canvas, index) {
  const p = pencil(canvas, 32, 32)
  index = pick(index)
  p.rect(0, 0, 32, 32, people[index][0])
  portrait(p, index)
}

// A reproducible layout keeps the skyline, floorboards and foliage still on updates.
function dice(seed) {
  return (limit) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed * limit) / 4294967296)
  }
}

function windowView(p, x, seed) {
  const { rect: r, round: b, oval: o, dot: d, line: l, at } = p
  const rand = dice(seed)
  at(x, 0, false, () => {
    r(-6, 0, 126, 50, '#dca979')
    r(-5, 0, 124, 47, '#ae7665')
    r(-4, 0, 122, 47, '#ffefc6')
    r(-1, 0, 116, 45, '#cb916e')
    for (const [y, h, c] of [
      [0, 11, '#83c7f1'],
      [11, 8, '#94d4f7'],
      [19, 7, '#aae0fa'],
      [26, 17, '#d4f1fa'],
    ])
      r(0, y, 114, h, c)
    for (let i = 0; i < 6; i++) {
      const a = 8 + i * 17 + rand(10),
        y = 8 + rand(15)
      r(a - 6, y + 2, 13, 2, '#eaf8ff')
      r(a - 3, y, 8, 3, '#fbffff')
      r(a + 2, y - 2, 5, 5, '#fbffff')
      r(a - 7, y + 2, 19, 1, '#fbffff')
      d(a - 9, y + 2, '#fbffff')
    }
    for (let layer = 0; layer < 2; layer++) {
      for (let a = 0; a < 109; ) {
        const w = 6 + rand(9),
          y = 17 + rand(14) + layer * 8
        const face = layer ? '#88aecb' : '#abcde0'
        r(a, y, w, 43 - y, face)
        r(a, y, w, 1, layer ? '#a5d1eb' : '#eff6ee')
        if (rand(2)) r(a + 1, y - 3, 3, 3, face)
        r(a + w - 3, y + 1, 3, 42 - y, layer ? '#7996bd' : '#94b7d6')
        for (let i = a + 1; i < a + w - 3; i += 3)
          for (let j = y + 3; j < 41; j += 4) if (rand(4)) r(i, j, 2, 2, rand(3) ? '#d2e9ed' : '#fbefc6')
        a += w + rand(3)
      }
    }
    for (let a = 4; a < 113; a += 5) {
      const y = 34 + rand(6)
      b(a - 4, y, 9, 10, 3, '#639c90')
      b(a - 4, y, 8, 6, 2, '#87b993')
      r(a - 3, y, 4, 2, '#bfda94')
    }
    for (const a of [0, 41, 82]) {
      for (let i = 0; i < 6; i++) l(a + i, 12, a + i - 12, 34, '#ffffff29')
      for (let i = 0; i < 2; i++) l(a + i + 8, 12, a + i - 4, 34, '#ffffff3d')
    }
    for (const a of [0, 38, 76, 114]) {
      r(a - 1, 0, 3, 45, '#bc816d')
      r(a, 0, 2, 45, '#fff4d9')
    }
    r(-2, 42, 118, 3, '#fffad9')
    r(-2, 44, 118, 1, '#e4b484')
    r(-8, 45, 130, 4, '#ad7060')
    r(-7, 45, 128, 2, '#ffd895')
    r(-7, 45, 128, 1, '#fff2bd')
    // Roman shade with a scalloped lip.
    r(-7, 0, 128, 9, '#533d6630')
    for (let i = 0; i < 8; i++) {
      const a = i * 16 - 7
      b(a, -5, 16, 12, 2, '#af7158')
      b(a + 1, -6, 14, 12, 2, i % 2 ? '#f2bc75' : '#ffda95')
      r(a + 1, 0, 14, 1, '#fff4bc')
      r(a + 1, 3, 14, 1, '#d6915b')
    }
    r(111, 5, 1, 12, '#796169')
    r(110, 17, 3, 3, '#cc8050')
    d(111, 17, '#ffe299')
  })
}

function plant(p, x, bottom, scale, pot, seed) {
  const { rect: r, round: b, dot: d, line: l, oval: o } = p
  const rand = dice(seed)
  const wide = scale,
    top = bottom - Math.round(scale * 1.35)
  o(x, bottom, wide + 3, 1, '#87596745')
  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? -1 : 1
    const u = x + side * Math.round(wide * (0.2 + i * 0.12))
    const v = top - Math.round(wide * (3 - i * 0.23 + rand(5) * 0.1))
    l(x, top + 2, u, v, '#347265')
    const size = Math.max(2, Math.round(wide * 0.38))
    for (let j = -size; j <= size; j++) {
      const len = 1 + Math.round((size - Math.abs(j)) * 0.82)
      r(u - len - Math.round(j * side * 0.55), v + j, 2 * len, 1, i % 3 ? '#387866' : '#609353')
      r(u - len - Math.round(j * side * 0.55), v + j, len, 1, i % 3 ? '#75b465' : '#9acd6e')
    }
    d(u, v - size, '#c1db7b')
  }
  b(x - wide, top, wide * 2, bottom - top, 2, '#885752')
  b(x - wide + 1, top, wide * 2 - 2, bottom - top - 1, 1, pot)
  r(x + Math.ceil(wide / 2), top + 2, Math.floor(wide / 2) - 1, bottom - top - 4, '#b7766477')
  r(x - wide - 1, top, 2 * wide + 2, 3, '#9f6860')
  r(x - wide, top, 2 * wide, 2, '#ffe6b4')
  r(x - wide + 2, top + 3, 1, bottom - top - 5, '#fff2ca')
}

function shelf(p, x, seed) {
  const { rect: r, round: b, line: l } = p
  const rand = dice(seed)
  const colors = ['#736eab', '#d27863', '#62a189', '#e3a45e', '#c76c87', '#729dbb']
  for (const y of [18, 37]) {
    r(x, y, 42, 6, '#77476422')
    r(x + 4, y + 1, 2, 6, '#ae7756')
    r(x + 36, y + 1, 2, 6, '#ae7756')
    r(x, y, 42, 3, '#975d52')
    r(x, y, 42, 2, '#d28a57')
    r(x, y, 42, 1, '#f3af6b')
    const n = y === 18 ? 23 : 36
    for (let a = x + 2; a < x + n; ) {
      const w = 2 + rand(3),
        h = 7 + rand(7)
      r(a, y - h, w, h, colors[rand(colors.length)])
      r(a, y - h, w, 1, '#80556688')
      r(a, y - h + 2, w - 1, 1, '#ffefcf')
      r(a + w - 1, y - h + 1, 1, h - 1, '#41366040')
      a += w
    }
    if (y === 18) {
      b(x + 26, 9, 12, 9, 1, '#a97452')
      r(x + 27, 10, 10, 7, '#fff2d1')
      r(x + 28, 11, 8, 5, '#8ac5cd')
      l(x + 28, 15, x + 32, 12, '#6f89ad')
      l(x + 32, 12, x + 35, 15, '#6f89ad')
      r(x + 28, 15, 8, 1, '#6c9c81')
    }
  }
}

function noticeboard(p) {
  const { rect: r, oval: o, line: l, dot: d } = p
  r(195, 7, 60, 33, '#784d6436')
  r(195, 5, 60, 33, '#976054')
  r(196, 6, 58, 30, '#ffcb8c')
  r(197, 7, 56, 28, '#a96756')
  r(198, 8, 54, 27, '#da9566')
  for (const [x, y, w, h, c] of [
    [201, 10, 12, 15, '#fffae9'],
    [235, 11, 7, 8, '#ffd26c'],
    [244, 11, 6, 7, '#bbebb4'],
    [235, 23, 14, 9, '#e6edff'],
    [204, 27, 8, 6, '#f69c9f'],
  ]) {
    r(x + 1, y + 1, w, h, '#97635366')
    r(x, y, w, h, c)
    r(x + (w >> 1), y - 1, 2, 2, '#bd5257')
    for (let j = 0; j < Math.floor((h - 2) / 3); j++) r(x + 2, y + 2 + 3 * j, w - 4 - j, 1, '#5e637f50')
  }
  o(224, 19, 8, 8, '#8f5852')
  o(224, 18, 8, 8, '#414158')
  o(224, 18, 7, 7, '#ffffe8')
  for (const [a, u] of [
    [0, -6],
    [-6, 0],
    [0, 6],
    [6, 0],
  ])
    d(224 + a, 18 + u, '#bc8261')
  l(224, 18, 220, 16, '#3d3850')
  l(224, 18, 228, 14, '#3d3850')
  d(224, 18, '#df7254')
}

function hangingFern(p, x) {
  const { rect: r, round: b, line: l } = p
  const leaves = ['#70a75d', '#aad273', '#45875a']
  l(x, 0, x - 7, 16, '#91685a')
  l(x, 0, x + 7, 16, '#91685a')
  b(x - 7, 15, 15, 9, 3, '#905d54')
  b(x - 6, 16, 13, 7, 2, '#f18558')
  r(x - 6, 17, 13, 2, '#ffb66a')
  r(x - 4, 21, 8, 1, '#ffe28d')
  for (let k = 0; k < 4; k++) {
    const a = x - 8 + k * 5
    b(a, 11 + (k % 2) * 2, 6, 6, 2, '#527649')
    b(a, 10 + (k % 2) * 2, 6, 5, 2, leaves[k % 2])
    b(a - 1, 15, 4, 3, 1, leaves[(k + 2) % 3])
  }
  for (const dir of [-1, 1]) {
    const a = x + dir * 8,
      count = dir === -1 ? 4 : 3
    r(a, 15, 1, 3 * count, '#38806c')
    for (let i = 0; i < count; i++) {
      b(a - 1 + (i % 2 ? -1 : 1), 15 + i * 3, 4, 3, 1, leaves[i % 3])
    }
  }
}

function room(p, count) {
  const { rect: r, line: l } = p
  const rand = dice(127)
  r(0, 0, 450, 100, '#ffe9bc')
  r(0, 0, 450, 4, '#f7d8ab')
  for (let i = 0; i < 72; i++) r(rand(445), rand(58), 3 + rand(8), 1, '#e4b28755')
  r(0, 51, 450, 10, '#f4c894')
  r(0, 55, 450, 6, '#b77559')
  r(0, 56, 450, 2, '#df975e')
  r(0, 59, 450, 2, '#8b5553')
  windowView(p, 23, 19)
  windowView(p, 313, 6)
  shelf(p, 147, 39)
  shelf(p, 261, 62)
  noticeboard(p)
  hangingFern(p, 322)
  r(0, 61, 450, 39, '#efb878')
  for (let layer = 0; layer < 5; layer++) {
    const y = 61 + layer * 8
    for (let x = -rand(55); x < 450; ) {
      const w = 43 + rand(29)
      r(x, y, w, 8, ['#f5c48a', '#efb880', '#f5be7b', '#fecb89', '#ecb479'][rand(5)])
      r(x, y, w, 1, '#c68869')
      r(x, y + 1, w, 1, '#ffdc9e')
      l(x, y, x + Math.round((225 - x) / 40), y + 7, '#cb8a66')
      r(x + 7 + rand(16), y + 3 + rand(3), 9 + rand(14), 1, '#c7835e77')
      r(x + w - 11, y + 4, 6, 1, '#ffe19e')
      x += w
    }
  }
  // Warm sunlight across the floorboards.
  for (const start of [8, 47, 86, 298, 337, 376]) {
    for (let y = 0; y < 39; y++) r(start - Math.floor(y * 0.74), y + 61, 33, 1, '#fff0a971')
  }
  for (const a of [0, 429]) {
    r(a, 53, 21, 29, '#955952')
    r(a, 54, 20, 26, '#c5845c')
    r(a, 52, 21, 3, '#ffc575')
    r(a, 53, 21, 1, '#ffdc94')
    for (let y = 57; y < 78; y += 7) {
      r(a + 2, y, 16, 6, '#a86553')
      r(a + 2, y, 16, 5, '#e49963')
      r(a + 8, y + 1, 5, 2, '#694655')
    }
  }
  plant(p, 8, 52, 8, '#fc996e', 25)
  plant(p, 443, 52, 8, '#92bbbf', 34)
  if (count % 2 === 0) plant(p, 225, 74, 7, '#cf8367', 9)
}

function monitor(p, index, online) {
  const { rect: r, round: b, dot: d } = p
  const [, hue, , hi] = people[index]
  const ink = '#342d47'
  b(7, 69, 20, 3, 1, ink)
  r(8, 69, 18, 2, '#63657d')
  r(13, 60, 7, 10, ink)
  r(14, 60, 4, 10, '#8d93b3')
  r(14, 60, 1, 10, '#e5dffe')
  b(0, 43, 33, 23, 2, ink)
  b(1, 44, 31, 20, 1, '#8587ac')
  b(1, 45, 30, 19, 1, '#4b506d')
  r(3, 45, 26, 1, '#737a9a')
  r(2, 47, 1, 14, '#656d8e')
  r(4, 63, 24, 1, '#363750')
  r(26, 64, 3, 1, online ? '#92ffb3' : '#dfc9ff')
  for (let i = 0; i < 5; i++) r(5 + i * 2, 48, 1, 2, '#33394f')
  // A four-tile sticker on each machine.
  b(13, 51, 7, 7, 1, '#393854')
  r(14, 52, 2, 2, hue)
  r(17, 52, 2, 2, hi)
  r(14, 55, 2, 2, hi)
  r(17, 55, 2, 2, hue)
  d(29, 46, '#d1d7fd')
}

function readingLight(p) {
  const { rect: r, round: b, line: l, dot: d } = p
  const edge = '#694048'
  b(29, 66, 10, 4, 1, edge)
  r(30, 67, 8, 2, '#ffd56e')
  l(33, 65, 39, 49, edge)
  l(34, 65, 40, 49, '#ed8755')
  l(35, 65, 41, 49, edge)
  l(39, 49, 31, 38, edge)
  l(40, 49, 32, 38, '#ffd365')
  l(41, 49, 33, 38, edge)
  b(38, 47, 5, 5, 2, edge)
  r(39, 48, 3, 3, '#ffb244')
  d(40, 49, '#fff6d7')
  b(26, 34, 8, 7, 2, edge)
  b(27, 35, 6, 5, 2, '#ffa734')
  r(25, 38, 10, 4, edge)
  r(26, 38, 8, 3, '#ffbf47')
  r(24, 40, 12, 2, edge)
  r(25, 40, 10, 1, '#ffe075')
  b(27, 41, 6, 3, 1, '#ffec8d')
  r(28, 41, 4, 2, '#fffadb')
  for (let i = 0; i < 24; i++) {
    const width = 4 + Math.floor(i * 0.35)
    r(30 - width, 42 + i, width * 2, 1, '#fff39724')
  }
}

function desk(p, member, index, online, manager) {
  const { rect: r, round: b, dot: d, line: l, oval: o, at } = p
  const avatar = pick(member.avatar)
  const [, jacket, fold, trim] = people[avatar]
  const edge = '#603d47'
  const skin = avatar === 4 || avatar === 7 ? '#c48262' : '#ffca9d'

  o(0, 92, 43, 5, '#9b63545c')
  // Casters, desk supports and the chair.
  r(-16, 71, 4, 17, '#494055')
  r(-16, 82, 2, 6, '#76617b')
  r(-25, 87, 22, 3, '#594761')
  r(-23, 87, 18, 1, '#7a6680')
  for (const a of [-26, -7]) b(a, 89, 6, 4, 1, '#44364d')
  for (const a of [-34, 29]) {
    r(a, 73, 6, 21, edge)
    r(a + 1, 74, 4, 18, '#a06353')
    r(a + 1, 77, 1, 14, '#e5a068')
    r(a - 1, 92, 8, 2, edge)
  }
  r(-31, 78, 64, 4, '#89544b')
  r(-30, 79, 60, 1, '#ad6950')
  b(-32, 41, 29, 28, 4, '#47344e')
  b(-31, 42, 27, 26, 3, fold)
  b(-29, 43, 24, 23, 4, jacket)
  r(-28, 44, 2, 14, trim)
  b(-27, 38, 19, 7, 2, '#513653')
  b(-26, 39, 17, 5, 1, fold)
  // Two legs and the occasional little drawer cabinet.
  for (const a of [-18, -6]) {
    b(a, 78, 8, 10, 1, '#39344f')
    b(a, 86, 10, 5, 2, '#372d4a')
    r(a + 1, 86, 8, 2, '#716386')
    r(a + 1, 89, 9, 1, '#efdfc9')
  }
  if (index % 2 === 0) {
    r(9, 80, 17, 14, edge)
    r(10, 81, 15, 11, '#cab8ad')
    for (const y of [82, 88]) {
      r(10, y, 15, 4, '#ffe3ba')
      r(15, y, 5, 2, '#8d5c52')
    }
  }
  at(-29, 30, false, () => portrait(p, avatar))
  b(-24, 60, 23, 7, 1, fold)
  r(-22, 60, 18, 5, jacket)
  r(-12, 60, 1, 5, trim)
  // Desk top, woodgrain and bevel.
  for (let i = 0; i < 12; i++) {
    const a = 35 + Math.floor(i / 3)
    r(-a, 64 + i, a * 2, 1, edge)
    if (i) r(1 - a, 64 + i, a * 2 - 2, 1, i < 5 ? '#eda568' : '#ffc77d')
  }
  r(-38, 75, 76, 5, edge)
  r(-37, 75, 74, 3, '#c77b56')
  r(-37, 75, 74, 1, '#ffdf98')
  r(-34, 77, 20, 1, '#a86350')
  r(17, 77, 13, 1, '#e69a61')
  r(-31, 72, 5, 1, '#fff1aa')
  r(22, 73, 11, 1, '#e59862')
  // Keys, sleeves and hands.
  b(-17, 66, 21, 6, 1, '#57475f')
  r(-16, 66, 19, 4, '#d2c7ce')
  for (let i = -15; i < 3; i += 3) r(i, 68, 2, 1, '#a798ab')
  for (const x of [-23, -9]) {
    b(x, 60, 8, 9, 2, edge)
    b(x + 1, 61, 7, 7, 2, fold)
    b(x + 1, 60, 6, 6, 2, jacket)
    r(x + 2, 61, 2, 3, trim)
    b(x + 4, 64, 7, 5, 1, edge)
    r(x + 5, 65, 5, 3, skin)
    d(x + 8, 67, '#d47e5e')
  }
  if (index === 1 || index === 3) {
    // Pencil cup.
    r(-32, 55, 1, 8, '#cc374f')
    l(-36, 54, -33, 63, '#295879')
    r(-30, 54, 2, 8, '#d99023')
    l(-27, 56, -30, 61, '#427a54')
    r(-34, 61, 7, 9, edge)
    r(-33, 62, 5, 7, trim)
    r(-33, 63, 1, 5, '#fff3de')
    r(-31, 67, 3, 1, jacket)
  } else {
    b(-37, 64, 6, 5, 1, edge)
    r(-36, 65, 4, 2, '#ffe196')
    b(-34, 62, 8, 9, 1, edge)
    r(-33, 63, 6, 7, '#fff3ce')
    r(-33, 63, 6, 1, '#945742')
    r(-32, 66, 4, 2, jacket)
    d(-30, 68, jacket)
    r(-31, 58, 1, 3, '#fffbdf')
    r(-30, 56, 1, 2, '#fffbee')
  }
  monitor(p, avatar, online)
  if (index === 0) plant(p, 31, 71, 3, '#f4b37e', 7)
  else if (index === 2) readingLight(p)
  else {
    for (let j = 0; j < 2; j++) {
      r(26 + j, 68 - 3 * j, 10, 4, edge)
      r(27 + j, 69 - 3 * j, 9, 2, j ? fold : trim)
      r(27 + j, 69 - 3 * j, 6, 1, '#ffefd2')
    }
    if (index === 1) {
      r(23, 48, 7, 6, '#ffe088')
      r(23, 48, 7, 1, '#ffbc64')
      r(24, 50, 5, 1, '#ca7852')
      r(24, 52, 3, 1, '#ca7852')
    }
  }

  if (manager) {
    at(-12, 21, false, () => {
      b(-7, 3, 15, 7, 2, '#82402f')
      for (const a of [-6, 0, 6]) {
        const y = a ? 1 : -1
        b(a - 2, y, 5, 5, 1, '#80432a')
        r(a - 1, y + 1, 3, 3, '#fff0a3')
        r(a - 1, y + 3, 3, 4, '#ffbd2d')
      }
      r(-6, 5, 13, 4, '#ffa612')
      r(-6, 5, 13, 2, '#ffe567')
      r(-5, 8, 11, 1, '#fff090')
      d(0, 6, '#ce5742')
      d(-4, 6, '#ff9232')
      d(4, 6, '#ff9232')
    })
  }
  if (online) {
    const ax = manager ? 5 : -11,
      ay = manager ? 24 : 20
    at(ax, ay, false, () => {
      b(-10, 1, 21, 12, 3, '#503484')
      b(-10, 0, 21, 12, 3, '#faf2ff')
      b(-9, 1, 19, 10, 2, '#7355ed')
      r(-3, 11, 5, 2, '#fff5ff')
      r(-3, 13, 2, 1, '#fff5ff')
      r(-3, 10, 4, 2, '#7355ed')
      for (const a of [-5, -1, 3]) r(a, 5, 2, 2, '#ffffff')
    })
  }
}

function sleepyCat(p, x, y) {
  const { rect: r, round: b, dot: d, line: l, oval: o, at } = p
  at(x, y, false, () => {
    const ink = '#88454a',
      fur = '#f4924f',
      cream = '#fff1d3'
    o(0, 1, 15, 2, '#af68567d')
    b(-14, -9, 23, 11, 5, ink)
    b(-13, -8, 21, 9, 4, fur)
    r(-9, -8, 2, 4, '#c7663f')
    r(-5, -8, 2, 3, '#c7663f')
    for (const a of [1, 10]) {
      r(a, -11, 3, 6, ink)
      r(a + 1, -10, 1, 4, '#f9b287')
    }
    b(-1, -8, 15, 9, 3, ink)
    b(0, -7, 13, 7, 2, fur)
    b(1, -4, 11, 4, 1, cream)
    r(2, -4, 3, 1, ink)
    r(8, -4, 3, 1, ink)
    d(6, -3, '#ad5755')
    l(5, -7, 6, -6, '#af5940')
    d(8, -7, '#af5940')
    b(-13, -3, 14, 5, 2, ink)
    b(-12, -2, 13, 3, 1, fur)
    r(-3, -2, 4, 3, cream)
  })
}

export function drawOffice(canvas, { members = [], activeId, managerId, dark = false } = {}) {
  const p = pencil(canvas, 450, 100)
  const team = members.slice(0, 4)
  room(p, team.length)
  if (team.length <= 1) {
    plant(p, 86, 84, 12, '#ee7d52', 91)
    plant(p, 364, 84, 12, '#8bbcbc', 82)
  }
  const step = 450 / Math.max(1, team.length)
  team.forEach((member, i) => {
    const x = Math.round((i + 0.5) * step)
    const active = activeId != null && member.id === activeId
    const manager = managerId != null && member.id === managerId
    p.at(x, 0, i % 2 === 1, () => desk(p, member, i, active, manager))
  })
  sleepyCat(p, team.length > 1 ? Math.round(step) : 134, 93)
  if (dark) p.rect(0, 0, 450, 100, '#20174235')
}
