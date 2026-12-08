import type { Member } from '../types/diwaniya';

/**
 * Each member's colour in the diwaniya chat (frame, name, ring round the face). Picked by the
 * app, nobody chooses: approved members in the order they joined take the colours in turn, so
 * no two share one while there are 12 or fewer. Worked out on the phone from the member list it
 * already has — nothing is read or written for it.
 */
const PALETTE = [
  '#FFD23F', // yellow
  '#5AB0FF', // blue
  '#4ADE80', // green
  '#C084FC', // purple
  '#FB923C', // orange
  '#F472B6', // pink
  '#22D3EE', // cyan
  '#A3E635', // lime
  '#2DD4BF', // teal
  '#818CF8', // indigo
  '#E879F9', // fuchsia
  '#FDBA74', // apricot
];

/** The others' bubble colour, so the member's tint mixes into it. */
const BUBBLE = [0x2b, 0x1d, 0x13];

export interface MemberColor {
  /** Frame, name and face ring. */
  line: string;
  /** Bubble background: the usual dark brown with a little of the colour. */
  bubble: string;
}

function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mixed = rgb.map((c, i) => Math.round(BUBBLE[i] * (1 - amount) + c * amount));
  return `rgb(${mixed.join(',')})`;
}

export function memberColors(members: Member[]): Map<string, MemberColor> {
  const joined = (m: Member) => m.joinedAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
  const ordered = members
    .filter((m) => m.approvalStatus === 'approved')
    .sort((a, b) => joined(a) - joined(b) || a.uid.localeCompare(b.uid));
  const out = new Map<string, MemberColor>();
  ordered.forEach((m, i) => {
    const line = PALETTE[i % PALETTE.length];
    out.set(m.uid, { line, bubble: tint(line, 0.09) });
  });
  return out;
}
