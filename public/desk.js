import { drawAvatar } from './studio.js'

// The portrait and the room share the same pixel grid. Read the opaque
// portrait first, then replace just its flat backdrop with the room.
function cutout(canvas, index) {
  drawAvatar(canvas, index)
  const pixels = canvas.getContext('2d').getImageData(0, 0, 32, 32).data
  const rgb = (at) => (pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2]
  const bg = rgb(0)
  const dots = []
  for (let i = 0; i < pixels.length; i += 4) {
    const color = rgb(i)
    if (color !== bg) dots.push([(i >> 2) % 32, i >> 7, '#' + color.toString(16).padStart(6, '0')])
  }
  return dots
}

// Jacket, cuff, edge and accent. The window stays warm when work pauses.
const palette = [
  ['#8474e3', '#544da7', '#383658', '#c5c2ff'],
  ['#f4ad43', '#bb6645', '#783942', '#ffe9a1'],
  ['#41bdab', '#29758a', '#234256', '#a1f6d6'],
  ['#e780ac', '#a84379', '#5e314d', '#ffc0d2'],
  ['#527dcb', '#334d86', '#393452', '#94d8fc'],
  ['#df8057', '#9b4651', '#442b44', '#ffca8b'],
  ['#dd6261', '#993964', '#552a3d', '#ffa27f'],
  ['#9a70d2', '#5c397f', '#352047', '#ebbcfa'],
]

function brush(canvas) {
  canvas.width = 124
  canvas.height = 60
  const g = canvas.getContext('2d')
  g.imageSmoothingEnabled = false
  function r(x, y, w, h, color) {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  function box(x, y, w, h, color) {
    r(x + 1, y, w - 2, h, color)
    r(x, y + 1, w, h - 2, color)
  }
  function line(x1, y1, x2, y2, color) {
    const n = Math.max(1, Math.abs(x2 - x1), Math.abs(y2 - y1))
    for (let i = 0; i <= n; i++) {
      const x = x1 + Math.round(((x2 - x1) * i) / n)
      const y = y1 + Math.round(((y2 - y1) * i) / n)
      r(x, y, 1, 1, color)
    }
  }
  return { r, box, line }
}

function windowView({ r, box, line }) {
  r(0, 0, 124, 60, '#ffe5b4')
  r(0, 0, 82, 35, '#b67c66')
  r(0, 0, 81, 33, '#ffe9ac')
  r(0, 0, 79, 33, '#dc956c')
  r(0, 0, 78, 32, '#8ac5ed')
  r(0, 6, 78, 10, '#a3d4ea')
  r(0, 12, 78, 8, '#c7e4ec')
  r(0, 17, 78, 15, '#fae5cf')
  for (const [x, y] of [
    [-1, 6],
    [14, 11],
    [52, 5],
    [70, 9],
  ]) {
    r(x, y, 13, 2, '#fffcee')
    r(x + 4, y - 2, 6, 2, '#fffcee')
    r(x + 8, y - 3, 3, 3, '#fffcee')
    r(x + 3, y + 2, 12, 1, '#ffe6c4')
    r(x + 16, y + 2, 2, 1, '#fffcee')
  }
  // Bright distant tower blocks, then rooftop foliage.
  for (const [x, y, w] of [
    [0, 19, 9],
    [10, 21, 7],
    [18, 15, 8],
    [26, 17, 12],
    [39, 15, 9],
    [49, 20, 11],
    [61, 14, 7],
    [68, 17, 10],
  ]) {
    r(x, y, w, 32 - y, '#95b4d3')
    r(x, y, w, 1, '#fff6de')
    r(x + 2, y - 2, 3, 2, '#acc3d8')
    r(x + w - 2, y + 1, 2, 31 - y, '#7495c3')
    for (let a = 1; a < w - 2; a += 3) {
      for (let b = y + 2; b < 28; b += 3) r(x + a, b, 2, 1, (a + b) % 2 ? '#ffe6ac' : '#c5e9fa')
    }
  }
  for (let i = 0; i < 13; i++) {
    const x = i * 6
    const y = 23 + ((i * 7) % 5)
    box(x, y, 7, 32 - y, '#5a9483')
    box(x, y, 6, 4, '#84b77b')
    r(x + 1, y, 3, 2, '#bcda84')
  }
  for (const x of [19, 61]) {
    for (let i = 0; i < 4; i++) line(x + i, 0, x + i - 15, 31, '#ffffff38')
    line(x + 6, 0, x - 9, 31, '#ffffff73')
  }
  for (const x of [28, 57]) {
    r(x, 0, 4, 32, '#b57855')
    r(x + 1, 0, 2, 32, '#fff4d2')
  }
  r(0, 31, 79, 2, '#fff2c5')
  r(0, 33, 84, 5, '#be8059')
  r(0, 33, 84, 2, '#ffcf80')
  r(0, 33, 84, 1, '#fffbc8')
  r(0, 37, 84, 1, '#9f6356')
  // Warm edge shadows run across the glass under the rolled blind.
  r(0, 0, 81, 4, '#89515f31')
  r(0, 0, 81, 2, '#dda063')
  r(0, 0, 81, 1, '#ffe4a0')
  r(75, 0, 1, 13, '#99755f')
  box(74, 11, 3, 4, '#ac6d4c')
}

function bookshelf({ r, box }) {
  r(85, 14, 39, 6, '#c78c6659')
  r(85, 13, 39, 4, '#955555')
  r(85, 13, 39, 2, '#e49c56')
  r(85, 13, 39, 1, '#ffcc80')
  r(88, 17, 2, 5, '#b97d54')
  let x = 87
  for (const [h, w, color] of [
    [10, 4, '#9e5792'],
    [12, 3, '#625699'],
    [8, 4, '#e6885d'],
    [9, 3, '#6daa89'],
    [11, 4, '#558fb2'],
  ]) {
    r(x, 13 - h, w, h, color)
    r(x, 14 - h, w - 1, 1, '#fff0cf')
    r(x, 11, w - 1, 1, '#ffda95')
    r(x + w - 1, 13 - h, 1, h, '#45325261')
    x += w
  }
  box(107, 3, 13, 10, '#8d5152')
  r(108, 4, 11, 8, '#ffbb7b')
  r(109, 5, 9, 6, '#fffbdb')
  r(110, 6, 7, 4, '#a0c4c2')
  r(112, 6, 2, 2, '#fffaa0')
  r(113, 8, 3, 2, '#65889d')
  r(110, 9, 7, 1, '#659374')
}

function leafPot({ r, box, line }) {
  for (const [x, y, dir] of [
    [108, 22, -1],
    [120, 23, 1],
    [114, 18, -1],
    [105, 27, -1],
    [122, 27, 1],
    [108, 31, -1],
    [121, 31, 1],
  ]) {
    line(114, 37, x, y, '#286657')
    for (let i = -3; i <= 3; i++) {
      const w = 4 - Math.abs(i)
      const a = x - Math.round((i * dir) / 2)
      r(a - w, y + i, w * 2, 1, '#397255')
      r(a - w, y + i, w, 1, y % 2 ? '#83bd53' : '#79ae6c')
      r(a - w, y + i, 1, 1, '#acd169')
    }
  }
  box(106, 36, 16, 12, '#8d5451')
  box(107, 37, 14, 10, '#e9835c')
  r(108, 38, 9, 8, '#ef9a65')
  r(105, 35, 18, 4, '#9e5651')
  r(106, 35, 16, 3, '#ffbf7b')
  r(106, 35, 16, 1, '#fff0ab')
  r(109, 39, 2, 5, '#ffcb86')
}

function tabletop({ r, box, line }) {
  r(0, 41, 124, 19, '#9e5b4d')
  r(0, 42, 124, 13, '#f1a95d')
  r(0, 44, 124, 11, '#fbc37c')
  r(0, 55, 124, 4, '#bd7450')
  r(0, 55, 124, 1, '#ffe49e')
  r(0, 59, 124, 1, '#79414a')
  for (const [x, y, n] of [
    [3, 43, 18],
    [4, 50, 11],
    [15, 53, 18],
    [100, 51, 15],
    [67, 53, 24],
    [29, 57, 19],
    [87, 58, 16],
  ])
    r(x, y, n, 1, '#c77a52')
  box(31, 47, 48, 7, '#c88b6e')
  box(34, 45, 38, 7, '#494059')
  box(34, 44, 38, 6, '#afabc1')
  r(35, 44, 36, 1, '#f2e8db')
  for (let i = 36; i < 71; i += 3) r(i, 46, 2, 1, '#635c7b')
  r(44, 48, 12, 1, '#f9f5e7')
  // A loose sketchbook and a pencil just at the edge of the table.
  box(4, 52, 23, 8, '#884545')
  box(4, 51, 23, 7, '#fcf5df')
  r(6, 52, 11, 1, '#99afbd')
  r(6, 54, 8, 1, '#99afbd')
  for (let i = 5; i <= 25; i += 3) r(i, 50, 1, 2, '#6c5666')
  line(14, 56, 24, 53, '#dc6945')
  line(14, 55, 24, 52, '#ffab43')
  r(13, 56, 1, 1, '#69444f')
}

function lamp({ r, box, line }) {
  const edge = '#694252'
  box(3, 42, 14, 5, edge)
  r(4, 43, 12, 2, '#f9b348')
  line(10, 42, 4, 24, edge)
  line(11, 42, 5, 24, '#f2a43f')
  line(12, 42, 6, 24, edge)
  for (let i = 0; i < 3; i++) line(4 + i, 23, 16 + i, 11, i === 1 ? '#ffc75c' : edge)
  box(2, 21, 7, 6, edge)
  box(3, 22, 5, 4, '#f7ae49')
  r(5, 23, 1, 2, '#fffbc2')
  box(14, 10, 10, 9, edge)
  box(15, 11, 8, 8, '#eda044')
  r(16, 12, 3, 3, '#ffe483')
  box(12, 15, 14, 5, edge)
  r(13, 16, 12, 3, '#ffbd41')
  r(11, 18, 16, 3, edge)
  r(12, 18, 14, 2, '#ffe079')
  box(15, 20, 8, 4, '#fffab8')
  for (let i = 0; i < 24; i++) {
    const w = 5 + Math.round(i / 3)
    r(19 - w, 21 + i, 2 * w, 1, '#ffe87947')
  }
}

function workstation({ r, box }, colors, light, blocked) {
  const [accent, , , top] = colors
  const dark = '#302940'
  box(69, 47, 35, 6, '#bb7654')
  box(73, 46, 26, 5, dark)
  r(74, 47, 24, 2, '#6d6d84')
  r(81, 41, 10, 7, dark)
  r(82, 41, 8, 7, '#8587a0')
  r(82, 41, 2, 7, '#aeacc0')
  box(67, 20, 38, 25, dark)
  box(68, 21, 36, 23, '#807d9d')
  box(68, 22, 35, 21, '#484865')
  r(70, 22, 31, 1, '#656788')
  r(69, 24, 1, 17, '#5b6082')
  r(71, 42, 30, 1, '#393956')
  for (let i = 71; i < 82; i += 2) r(i, 24, 1, 2, '#2d304e')
  r(97, 43, 3, 1, light)
  r(82, 29, 8, 8, dark)
  for (let i = 0; i < 4; i++) r(83 + 4 * (i % 2), 30 + 4 * (i >> 1), 3, 3, i === 0 || i === 3 ? accent : top)
  r(93, 25, 8, 7, '#bb664a')
  r(93, 24, 8, 7, blocked ? '#ffaf75' : '#ffe58a')
  r(94, 25, 6, 1, '#eb9e54')
  r(94, 27, 5, 1, '#bf7259')
  r(94, 29, 3, 1, '#bf7259')
}

function mug({ r, box }, accent) {
  box(15, 47, 15, 4, '#c28055')
  box(13, 39, 8, 8, '#77434d')
  r(14, 40, 5, 6, '#fff6dc')
  r(15, 41, 4, 4, '#d88b5e')
  box(17, 37, 12, 12, '#844852')
  box(18, 38, 10, 10, '#fff8db')
  r(18, 38, 10, 1, '#89503e')
  r(26, 39, 2, 8, '#f4ba93')
  r(20, 42, 5, 2, accent)
  r(21, 44, 3, 1, accent)
  r(20, 32, 1, 3, '#fffada')
  r(21, 31, 1, 1, '#fffae4')
  r(24, 30, 1, 5, '#fffada')
}

function status({ r, box }, blocked) {
  box(60, 4, 20, 13, '#65507a')
  box(60, 3, 20, 13, '#fffced')
  box(61, 4, 18, 11, blocked ? '#e48539' : '#7361ea')
  r(63, 15, 6, 2, '#fffced')
  r(63, 17, 3, 1, '#fffced')
  r(64, 14, 4, 2, blocked ? '#e48539' : '#7361ea')
  if (blocked) {
    r(67, 7, 2, 6, '#fff5d3')
    r(71, 7, 2, 6, '#fff5d3')
  } else {
    for (const x of [65, 69, 73]) r(x, 9, 2, 2, '#fff')
  }
}

export function drawDesk(canvas, { avatar = 0, active = false, blocked = false } = {}) {
  const id = Number.isInteger(avatar) && palette[avatar] ? avatar : 0
  const colors = palette[id]
  const [jacket, fold, edge, trim] = colors
  const face = cutout(canvas, id)
  const ink = brush(canvas)
  const { r, box } = ink
  windowView(ink)
  bookshelf(ink)
  // Cushioned seat, collar, and the same silhouette as the team view.
  box(27, 22, 33, 24, edge)
  box(28, 23, 31, 22, fold)
  box(29, 25, 29, 20, jacket)
  r(30, 26, 2, 12, trim)
  box(31, 19, 24, 8, edge)
  box(32, 20, 22, 6, fold)
  r(36, 37, 25, 7, edge)
  r(37, 38, 22, 6, jacket)
  for (const [x, y, color] of face) r(x + 31, y + 8, 1, 1, color)
  tabletop(ink)
  r(40, 40, 18, 4, jacket)
  r(40, 43, 18, 1, fold)
  r(47, 40, 1, 3, trim)
  r(47, 41, 1, 1, fold)
  lamp(ink)
  leafPot(ink)
  const skin = id === 4 || id === 7 ? '#c48262' : id === 2 || id === 5 ? '#f5b57f' : '#ffdab3'
  for (const x of [34, 52]) {
    box(x, 38, 10, 10, edge)
    box(x + 1, 38, 8, 9, fold)
    box(x + 1, 37, 7, 8, jacket)
    r(x + 2, 39, 3, 2, trim)
    box(x + 4, 43, 9, 6, edge)
    box(x + 5, 44, 7, 4, skin)
    r(x + 9, 46, 1, 2, '#bf7061')
  }
  mug(ink, jacket)
  workstation(ink, colors, blocked ? '#ffab56' : active ? '#80ffbe' : trim, blocked)
  if (active || blocked) status(ink, blocked)
}
