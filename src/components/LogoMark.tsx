import { useId } from 'react';

/**
 * The Flytics mark as inline SVG — the app's one source of truth for the logo.
 *
 * Rebuilt as vector from public/new-logo.png (top-logo.jpg is the same artwork
 * on white, at less than half the resolution), and measured rather than traced
 * by eye:
 *
 *   ring    least-squares circle fit over 171 radial samples —
 *           centre (628, 583.4), centreline R 327.2, stroke 50.5, rms 1.6px
 *   radar   four arcs at R 67/125/188/255, each radius confirmed twice:
 *           by radial scan and by where the blips fall on them
 *   leg     five-vertex chevron, Moore-boundary traced then simplified
 *   plane   two facets, likewise traced — the dart is not a flat triangle
 *
 * That precision is what makes the intro possible at all: every part is a
 * named shape rather than a region of pixels.
 *
 * Inline rather than <img src="logo-mark.svg"> because the animation has to
 * reach individual paths. public/logo-mark.svg carries the same artwork for
 * the favicon and any plain <img> use.
 *
 * Every animated path carries pathLength="1", normalising it to a length of 1
 * whatever its real geometry — so a draw-on is always `stroke-dashoffset: 1
 * -> 0`, with no arc lengths to measure or keep in sync when the art shifts.
 */
type Props = {
  /** Play the build-on intro. Static when false — the header, and any other
   * ordinary use. */
  animate?: boolean;
  className?: string;
  /** Rendered size in px. The viewBox does the rest. */
  size?: number;
  title?: string;
  /**
   * Run the radar sweep: a beam rotating inside the dish, trailing a fading
   * wedge behind it. This is the loading state (see LogoLoader) — it loops
   * forever by nature, which is exactly what an indeterminate wait needs, and
   * it is the mark's own iconography rather than a generic ring borrowed from
   * somewhere else.
   */
  sweep?: boolean;
};

/** x, top y, baseline y. Baselines are set against the white ribbon's lower
 * edge at each bar's x, so the swoosh crops every foot — in the artwork the
 * pins stand on the ribbon rather than hanging through it. Drawn bottom-to-top
 * so the dash animation grows them upward. */
const BARS: [number, number, number][] = [
  [521, 786, 920], [561, 824, 925], [598, 760, 928],
  [637, 703, 928], [675, 784, 925], [713, 732, 922],
  [750, 642, 915], [788, 701, 905], [826, 738, 885],
];

/** cx, cy, r — radar blips, in the order they light up. */
const BLIPS: [number, number, number][] = [
  [446, 407, 14], [397, 476, 11], [630, 396, 13], [629, 459, 12],
  [628, 516, 10], [492, 452, 6], [537, 499, 7], [579, 537, 5], [501, 575, 5],
];

/** d, stroke width — the four radar arcs, heaviest outermost.
 *
 * Extents and weights come from sweeping each radius for cyan ink rather than
 * from the eye: 161-311deg, 165-300, 172-292, 200-296. The strokes are
 * thinner than new-logo.png makes them look, because that rendition carries a
 * glow — top-logo.jpg, the same art without the bloom, shows the true weight. */
const ARCS: [string, number][] = [
  ['M 386.9 666.4 A 255 255 0 0 1 795.3 390.9', 5],
  ['M 446.4 632.1 A 188 188 0 0 1 722.0 420.6', 3],
  ['M 504.2 600.8 A 125 125 0 0 1 674.8 467.5', 2.2],
  ['M 565.0 560.5 A  67  67 0 0 1 657.4 523.2', 2],
];

export function LogoMark({ animate = false, className, size, title, sweep = false }: Props) {
  const cls = ['logo-mark', animate ? 'is-animating' : '', sweep ? 'is-sweeping' : '', className]
    .filter(Boolean).join(' ');
  // The mark renders more than once at a time (the splash and the header
  // overlap during the hand-off) and a gradient is addressed by id. Fixed ids
  // would collide, and whichever came first in the document would silently
  // paint both.
  const uid = useId();
  const ring = `r${uid}`, leg = `l${uid}`, arc = `a${uid}`;
  const tw = `tw${uid}`, tb = `tb${uid}`, tc = `tc${uid}`;
  const wing = `wg${uid}`, body = `bd${uid}`;
  const sweepGrad = `sw${uid}`, dish = `dh${uid}`;

  return (
    <svg
      className={cls}
      viewBox="268 224 798 716"
      width={size}
      height={size ? Math.round((size * 716) / 798) : undefined}
      role={title ? 'img' : 'presentation'}
      aria-label={title}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={ring} x1="0.62" y1="0" x2="0.38" y2="1">
          <stop offset="0" stopColor="#0043fb" />
          <stop offset="0.5" stopColor="#005cfe" />
          <stop offset="1" stopColor="#0b86ff" />
        </linearGradient>
        <linearGradient id={leg} gradientUnits="userSpaceOnUse" x1="828" y1="760" x2="1011" y2="907">
          <stop offset="0" stopColor="#0a6cff" />
          <stop offset="1" stopColor="#1f8dff" />
        </linearGradient>

        {/* The arcs are brightest where they emerge on the left and fade
            toward the upper right. One gradient in user space fades all four
            consistently by x, which is what the artwork does. */}
        <linearGradient id={arc} gradientUnits="userSpaceOnUse" x1="370" y1="0" x2="790" y2="0">
          <stop offset="0" stopColor="#22d7ff" stopOpacity="1" />
          <stop offset="0.55" stopColor="#22d7ff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#22d7ff" stopOpacity="0.35" />
        </linearGradient>

        <linearGradient id={tw} gradientUnits="userSpaceOnUse" x1="430" y1="880" x2="900" y2="820">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#ffffff" />
          <stop offset="1" stopColor="#a9d6f6" />
        </linearGradient>
        <linearGradient id={tb} gradientUnits="userSpaceOnUse" x1="495" y1="700" x2="890" y2="435">
          <stop offset="0" stopColor="#0a4fe0" stopOpacity="0" />
          <stop offset="0.3" stopColor="#0d5cf5" />
          <stop offset="1" stopColor="#1f8dff" />
        </linearGradient>
        <linearGradient id={tc} gradientUnits="userSpaceOnUse" x1="400" y1="880" x2="800" y2="460">
          <stop offset="0" stopColor="#00c8ff" />
          <stop offset="0.5" stopColor="#22d7ff" />
          <stop offset="1" stopColor="#7fe6ff" />
        </linearGradient>

        <linearGradient id={wing} gradientUnits="userSpaceOnUse" x1="719" y1="449" x2="1055" y2="331">
          <stop offset="0" stopColor="#dbe7f5" />
          <stop offset="0.4" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
        <linearGradient id={body} gradientUnits="userSpaceOnUse" x1="811" y1="582" x2="1055" y2="331">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eef5ff" />
        </linearGradient>

        {sweep && <>
          {/* Fades from nothing at the tail of the wedge to full at the
              leading edge, so the beam reads as travelling rather than as a
              wedge that happens to be rotating. */}
          <linearGradient id={sweepGrad} gradientUnits="userSpaceOnUse"
                          x1="0" y1="-127.5" x2="127.5" y2="0">
            <stop offset="0" stopColor="#22d7ff" stopOpacity="0" />
            <stop offset="0.55" stopColor="#2ad9ff" stopOpacity="0.30" />
            <stop offset="1" stopColor="#8df0ff" stopOpacity="0.72" />
          </linearGradient>
          {/* Keeps the beam inside the outermost radar arc instead of
              spilling across the ring. */}
          <clipPath id={dish}><circle cx="628" cy="583.4" r="255" /></clipPath>
        </>}
      </defs>

      {/* Q ring — two arcs, so the gap where the plane crosses (313-334deg) is
          real rather than painted over. It stops at 156deg: below that the
          swoosh takes over, and that hand-off is what makes the mark a Q. */}
      <g fill="none" stroke={`url(#${ring})`} strokeWidth="50.5">
        <path className="lm-ring lm-ring-a" pathLength="1" d="M 329.1 716.5 A 327.2 327.2 0 0 1 851.2 344.2" />
        <path className="lm-ring lm-ring-b" pathLength="1" d="M 922.1 440.0 A 327.2 327.2 0 0 1 911.4 747.0" />
      </g>

      {/* (903,800) is a shallow concave notch on the leg's inner edge */}
      <path className="lm-leg" fill={`url(#${leg})`} d="M 881 743 L 828 802 L 932 907 L 1011 907 L 903 800 Z" />

      {/* Radar sweep. Sits under the arcs and blips so they stay legible as
          the beam passes beneath them, and under the swoosh and plane so
          those occlude it exactly as they occlude the dish itself. */}
      {sweep && (
        <g clipPath={`url(#${dish})`}>
          {/* Authored around (0,0) — the stylesheet carries it to the dish
              centre. Anchoring a rotation with transform-origin alone does not
              survive this viewBox's offset, so the translate lives in the
              transform itself where it is unambiguous. */}
          <g className="lm-sweep">
            <path fill={`url(#${sweepGrad})`} d="M 0 0 L 0 -255 A 255 255 0 0 1 255 0 Z" />
            {/* The leading edge, bright and a touch heavier than the trail —
                without it the wedge reads as a smudge rather than a beam. */}
            <path stroke="#eafbff" strokeWidth="7" strokeLinecap="round" fill="none" opacity="0.95" d="M 0 0 L 255 0" />
          </g>
        </g>
      )}

        <g fill="none" stroke={`url(#${arc})`} strokeLinecap="round">
          {ARCS.map(([d, w], i) => (
            <path key={d} className="lm-arc" style={{ animationDelay: `${220 + i * 90}ms` }}
                  pathLength="1" strokeWidth={w} d={d} />
          ))}
        </g>
        {/* sweep tick at the top of the outer arc, and the marker tick on the
            large blip at (446,407) */}
        <g fill="none" stroke="#22d7ff" strokeLinecap="round">
          <path className="lm-arc" style={{ animationDelay: '560ms' }} pathLength="1" strokeWidth="9" d="M 629 309 L 629 349" />
          <path className="lm-arc" style={{ animationDelay: '620ms' }} pathLength="1" strokeWidth="7" d="M 446 407 L 431 392" />
        </g>

        <g fill="#22d7ff">
          {BLIPS.map(([cx, cy, r], i) => (
            <circle key={`${cx}-${cy}`} className="lm-blip"
                    style={{ animationDelay: `${550 + i * 40}ms` }} cx={cx} cy={cy} r={r} />
          ))}
        </g>

        <g stroke="#22d7ff" strokeWidth="7.5" fill="none">
          {BARS.map(([x, top, bottom], i) => (
            <path key={x} className="lm-bar" style={{ animationDelay: `${700 + i * 40}ms` }}
                  pathLength="1" d={`M ${x} ${bottom} V ${top}`} />
          ))}
        </g>
        <g fill="#22d7ff">
          {BARS.map(([x, top], i) => (
            <circle key={x} className="lm-blip" style={{ animationDelay: `${850 + i * 40}ms` }}
                    cx={x} cy={top} r={10} />
          ))}
        </g>

      {/* Swoosh — three parallel ribbons. Cyan runs outermost and tapers to a
          point at (437,894); a narrow blue accent sits between it and the
          white over the upper run only, having faded out by the time the curve
          reaches the bottom left. The blue reaches (890,435) so it shows
          through the dart's fold. */}
      <path className="lm-swoosh lm-swoosh-cyan" pathLength="1"
            fill="none" stroke={`url(#${tc})`} strokeWidth="44" strokeLinecap="round"
            d="M 790 455 Q 660 530 550 607 Q 402 713 348 796 Q 334 852 437 894" />
      <path className="lm-swoosh lm-swoosh-blue" pathLength="1"
            fill="none" stroke={`url(#${tb})`} strokeWidth="19" strokeLinecap="round"
            d="M 890 435 Q 765 505 670 560 Q 570 620 495 700" />
      <path className="lm-swoosh lm-swoosh-white" pathLength="1"
            fill="none" stroke={`url(#${tw})`} strokeWidth="50"
            d="M 855 492 Q 700 560 560 650 Q 442 730 423 826 Q 418 893 560 906 Q 702 919 814 876 Q 863 855 897 830" />

      {/* Paper plane — two facets meeting at (897,430) and opening out to the
          lower left; the blue ribbon showing through that V is what reads as
          the fold. */}
      <g className="lm-plane">
        <path fill={`url(#${body})`} d="M 1055 331 L 894 478 L 811 582 L 814 512 L 897 430 Z" />
        <path fill={`url(#${wing})`} d="M 1055 331 L 897 430 L 790 475 L 719 449 Z" />
      </g>
    </svg>
  );
}
