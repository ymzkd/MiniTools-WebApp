import React, { useEffect, useRef, useState } from 'react';
import { Activity, Building2, Check, EyeOff, Layers, MapPinned, Waves, Wind } from 'lucide-react';
import type { ZoneOverlay, MapAnnotations } from './HazardMap';

// 地図の上に重ねる操作ボタン。
//   左上 … 面のオーバーレイ(排他)。分類ごとに1アイコンで、押すと項目のメニューが横に開く。
//   右上 … 地点の表示(個別に ON/OFF)。1ボタンに折りたたみ、押すとパネルが開く。
// 開くのは同時に1つだけで、外を押すと閉じる。左のメニューは項目を選んでも閉じる
// (右は続けて切り替えられるよう、チェックしても閉じない)。
// アイコンの名前はホバー/フォーカスで出す。ホバーの無い端末でも分かるよう、メニューの先頭にも出す。

type OverlayItem = { val: Exclude<ZoneOverlay, 'none'>; label: string };
interface OverlayGroup {
  key: string;
  Icon: React.ComponentType<{ className?: string }>;
  label: string;
  // 小見出し(heading)は、性質の違う項目を1分類にまとめたときだけ付ける
  sections: { heading?: string; items: OverlayItem[] }[];
}

// 項目を増やすときは、まず既存の分類に入らないかを考える(分類=左の列のアイコン数は増やしにくい)。
const OVERLAY_GROUPS: OverlayGroup[] = [
  {
    key: 'wind-snow',
    Icon: Wind,
    label: '風・雪',
    sections: [
      {
        items: [
          { val: 'wind', label: '基準風速 地域区分' },
          { val: 'depth', label: '積雪深' },
          { val: 'snow_zones', label: '積雪 地域区分' },
        ],
      },
    ],
  },
  {
    key: 'seismic',
    Icon: Activity,
    label: '地震',
    sections: [
      {
        items: [
          { val: 'seismic', label: '地震地域係数' },
          { val: 'faults', label: '震源断層' },
        ],
      },
    ],
  },
  {
    key: 'ground',
    Icon: Layers,
    label: '地盤',
    sections: [
      {
        items: [
          { val: 'amp', label: '地盤増幅率' },
          { val: 'vs350', label: '工学的基盤深さ' },
          // 広域=密度ヒートマップ、ズームイン=個別マーカー。マーカーだけ出すのは右上の boringPts
          { val: 'boring', label: 'ボーリング調査データ' },
        ],
      },
    ],
  },
  {
    key: 'water-landslide',
    Icon: Waves,
    label: '水害・土砂',
    // どちらもハザードマップポータルの公開ラスタタイル(disaportal.ts)
    sections: [
      {
        heading: '洪水',
        items: [
          { val: 'flood_l1', label: '浸水深（計画規模）' },
          { val: 'flood_l2', label: '浸水深（想定最大規模）' },
          { val: 'flood_kaoku', label: '家屋倒壊等氾濫想定区域' },
        ],
      },
      {
        heading: '土砂災害',
        items: [
          { val: 'dosha_kyukei', label: '急傾斜地の崩壊（崖）' },
          { val: 'dosha_dosekiryu', label: '土石流' },
          { val: 'dosha_jisuberi', label: '地すべり' },
        ],
      },
    ],
  },
  {
    key: 'urban',
    Icon: Building2,
    label: '都市計画',
    sections: [
      {
        items: [
          { val: 'urban', label: '都市計画区域' },
          { val: 'fire_zones', label: '防火・準防火地域' },
          { val: 'authority', label: '特定行政庁' },
        ],
      },
    ],
  },
];

const ANNOT_ITEMS: { key: keyof MapAnnotations; label: string; hint: string }[] = [
  { key: 'seaCircle', label: '海率円', hint: '海率を算定する半径の円（積雪荷重）' },
  { key: 'shoreLine', label: '海岸線測線', hint: '最寄りの海岸線・湖岸線までの測線（風荷重）' },
  { key: 'nearbyFaults', label: '近隣の震源', hint: 'この地点に想定地震の波形がある断層を強調' },
  { key: 'boringPts', label: 'ボーリング地点', hint: 'ボーリング調査地点のマーカー（ズームインで表示。クリックで柱状図）' },
];

// メニューの縦位置の計算に使う寸法(px)。下の JSX の高さのクラスと揃えること。
const MARGIN = 12; // top-3
const BUTTON_STEP = 40; // h-9 + gap-1
const TITLE_H = 32;
const HEADING_H = 26;
const ROW_H = 38;

// 開いたメニューは押したボタンの高さに揃え、下端がはみ出すぶんだけ上へずらす。
function menuTop(group: OverlayGroup, index: number): string {
  const rows = group.sections.reduce((n, s) => n + s.items.length, 0);
  const headings = group.sections.filter((s) => s.heading).length;
  const height = 12 + TITLE_H + rows * ROW_H + headings * HEADING_H; // 12 = p-1.5 の上下
  const want = MARGIN + 4 + BUTTON_STEP * (index + 1); // +1 は先頭の「なし」
  return `clamp(8px, ${want}px, calc(100% - ${height + 8}px))`;
}

// 右上のパネルを表す openPanel の値(左のメニューは分類の key)
const ANNOT_PANEL = 'annotations';

const MAP_CANVAS = '.maplibregl-canvas-container';
const isOnMap = (t: EventTarget | null) => t instanceof Element && t.closest(MAP_CANVAS) !== null;

// メニューを閉じるために地図を押したときに、地点の指定まで動かさないよう、続くクリックを1回だけ
// 地図へ届かないようにする。ドラッグ等でクリックが来なければ、次に押した時点で解除する。
function swallowNextMapClick() {
  const done = () => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerdown', done, true);
  };
  const onClick = (e: MouseEvent) => {
    if (isOnMap(e.target)) e.stopPropagation();
    done();
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerdown', done, true);
}

const CARD = 'bg-white dark:bg-gray-800 rounded-lg shadow-lg';
const ROW =
  'flex w-full h-[38px] items-center gap-2.5 rounded-md px-3 text-left text-[13px] whitespace-nowrap transition-colors';
const ROW_IDLE = 'text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700';
const TITLE = 'h-8 px-3 pt-[7px] text-[13px] font-bold text-gray-900 dark:text-gray-100';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  Icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  open?: boolean;
  tipSide: 'left' | 'right';
}

const IconButton: React.FC<IconButtonProps> = ({ Icon, label, active, open, tipSide, ...rest }) => (
  <button
    type="button"
    aria-label={label}
    className={`group relative inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
      active
        ? 'bg-blue-500 text-white'
        : open
          ? 'bg-gray-200 text-gray-700 dark:bg-gray-600 dark:text-gray-100'
          : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
    }`}
    {...rest}
  >
    <Icon className="h-5 w-5" />
    {/* 開いている間はメニューの見出しに名前が出るので、吹き出しは出さない */}
    {!open && (
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 hidden -translate-y-1/2 whitespace-nowrap rounded-md bg-gray-800 px-2 py-1 text-xs font-medium text-white shadow group-focus-visible:block [@media(hover:hover)]:group-hover:block dark:bg-gray-700 ${
          tipSide === 'right' ? 'left-full ml-2.5' : 'right-full mr-2.5'
        }`}
      >
        {label}
      </span>
    )}
  </button>
);

interface MapControlsProps {
  overlay: ZoneOverlay;
  onOverlayChange: (overlay: ZoneOverlay) => void;
  annotations: MapAnnotations;
  onToggleAnnotation: (key: keyof MapAnnotations) => void;
}

const MapControls: React.FC<MapControlsProps> = ({ overlay, onOverlayChange, annotations, onToggleAnnotation }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [openPanel, setOpenPanel] = useState<string | null>(null);
  const annotOpen = openPanel === ANNOT_PANEL;

  useEffect(() => {
    if (!openPanel) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setOpenPanel(null);
      if (isOnMap(e.target)) swallowNextMapClick();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [openPanel]);

  const toggle = (key: string) => setOpenPanel((cur) => (cur === key ? null : key));
  const pick = (val: ZoneOverlay) => {
    // 選択中の項目をもう一度押すと消す
    onOverlayChange(overlay === val ? 'none' : val);
    setOpenPanel(null);
  };

  const openIndex = OVERLAY_GROUPS.findIndex((g) => g.key === openPanel);
  const menu = openIndex === -1 ? null : OVERLAY_GROUPS[openIndex];

  return (
    <div ref={rootRef} className="contents">
      <div className={`absolute left-3 top-3 z-[3] flex flex-col gap-1 p-1 ${CARD}`}>
        <IconButton
          Icon={EyeOff}
          label="なし"
          tipSide="right"
          active={overlay === 'none'}
          aria-pressed={overlay === 'none'}
          onClick={() => pick('none')}
        />
        {OVERLAY_GROUPS.map((g) => (
          <IconButton
            key={g.key}
            Icon={g.Icon}
            label={g.label}
            tipSide="right"
            active={g.sections.some((s) => s.items.some((i) => i.val === overlay))}
            open={openPanel === g.key}
            aria-expanded={openPanel === g.key}
            onClick={() => toggle(g.key)}
          />
        ))}
      </div>

      {menu && (
        // 凡例(左下)と重なるときは、操作中のメニューを手前に出す
        <div
          role="group"
          aria-label={menu.label}
          className={`slim-scrollbar absolute left-16 z-[4] max-h-[calc(100%-16px)] w-[232px] overflow-y-auto p-1.5 ${CARD}`}
          style={{ top: menuTop(menu, openIndex) }}
        >
          <div className={TITLE}>{menu.label}</div>
          {menu.sections.map((s) => (
            <div key={s.heading ?? menu.key}>
              {s.heading && (
                <div className="h-[26px] px-3 pt-[7px] text-xs font-medium text-gray-600 dark:text-gray-400">
                  {s.heading}
                </div>
              )}
              {s.items.map((i) => {
                const on = i.val === overlay;
                return (
                  <button
                    key={i.val}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pick(i.val)}
                    className={`${ROW} ${
                      on
                        ? 'bg-blue-50 font-bold text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                        : ROW_IDLE
                    }`}
                  >
                    <span
                      className={`h-4 w-4 flex-none rounded-full bg-white ${
                        on ? 'border-[5px] border-blue-600' : 'border-[1.5px] border-gray-500 dark:bg-transparent'
                      }`}
                    />
                    {i.label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      <div className={`absolute right-3 top-3 z-[3] p-1 ${CARD}`}>
        <IconButton
          Icon={MapPinned}
          label="地点の表示"
          tipSide="left"
          open={annotOpen}
          aria-expanded={annotOpen}
          onClick={() => toggle(ANNOT_PANEL)}
        />
      </div>

      {annotOpen && (
        <div
          role="group"
          aria-label="地点の表示"
          className={`absolute right-3 top-[62px] z-[4] w-[184px] p-1.5 ${CARD}`}
        >
          <div className={TITLE}>地点の表示</div>
          {ANNOT_ITEMS.map(({ key, label, hint }) => {
            const on = annotations[key];
            return (
              <button
                key={key}
                type="button"
                role="checkbox"
                aria-checked={on}
                title={hint}
                onClick={() => onToggleAnnotation(key)}
                className={`${ROW} ${
                  on
                    ? 'font-bold text-blue-700 hover:bg-gray-100 dark:text-blue-300 dark:hover:bg-gray-700'
                    : ROW_IDLE
                }`}
              >
                <span
                  className={`flex h-4 w-4 flex-none items-center justify-center rounded border-[1.5px] ${
                    on ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-500 bg-white dark:bg-transparent'
                  }`}
                >
                  {on && <Check className="h-3 w-3" strokeWidth={4} />}
                </span>
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default MapControls;
