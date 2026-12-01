import React from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  MapPin,
  Phone,
  RotateCcw,
  ShoppingBag,
  Store,
} from 'lucide-react';
import { Language, OnlineOrderDoc, OnlineOrderStatus } from '../types';
import { formatMoney } from '../engine/calculations';
import { canCustomerCancelOrder, toDateSafe } from '../engine/onlineOrdering';

/**
 * Crisp 24x24 motorcycle/delivery-scooter outline icon matching Lucide geometry.
 */
export const DeliveryMotorcycleIcon: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <circle cx="5.5" cy="17.5" r="2.75" />
    <circle cx="18.5" cy="17.5" r="2.75" />
    <path d="M5.5 17.5h4.2l2.6-5.5h3.2l2.4 5.5" />
    <path d="M13.5 7h2.8l1.2 5" />
    <path d="M3.5 11.5h4.5v3H3.5z" />
    <path d="M9.5 12h4.2" />
  </svg>
);

const CookingPotStepIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M9 4.5v2" />
    <path d="M12 3.5v3" />
    <path d="M15 4.5v2" />
    <path d="M4 10h16" />
    <path d="M2.5 11.5h1.5" />
    <path d="M20 11.5h1.5" />
    <path d="M5.5 10v6.5A3.5 3.5 0 0 0 9 20h6a3.5 3.5 0 0 0 3.5-3.5V10" />
  </svg>
);

/**
 * Maps an order status to the active index on the 4-step tracking progress bar (0..3), or -1 if cancelled.
 */
export function resolveOrderTrackingStepIndex(status: OnlineOrderStatus): number {
  switch (status) {
    case 'pending':
      return 0;
    case 'accepted':
    case 'preparing':
      return 1;
    case 'ready_for_pickup':
    case 'out_for_delivery':
      return 2;
    case 'completed':
      return 3;
    case 'cancelled':
      return -1;
    default:
      return 0;
  }
}

const OrderStatusSceneArtwork: React.FC<{
  status: OnlineOrderStatus;
  orderMode: OnlineOrderDoc['orderMode'];
}> = ({ status, orderMode }) => {
  if (status === 'out_for_delivery') {
    return (
      <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#DCF0FA] select-none">
        <svg
          viewBox="0 0 360 156"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          {/* Sky & clouds */}
          <rect width="360" height="156" fill="#DCF0FA" />
          <path
            d="M42 32c-5 0-9-3.5-9-8s4-8 9-8c1.6-4.5 5.8-7.5 10.8-7.5 6.3 0 11.4 5 11.4 11.2 3.2.8 5.5 3.6 5.5 7 0 4-3.3 7.3-7.4 7.3H42z"
            fill="#EEF8FE"
          />
          <path
            d="M294 34c-4.5 0-8-3-8-7s3.5-7 8-7c1.4-4 5-6.8 9.6-6.8 5.6 0 10.1 4.4 10.1 9.9 2.9.7 4.9 3.2 4.9 6.2 0 3.6-3 6.5-6.6 6.5H294z"
            fill="#EEF8FE"
          />

          {/* City skyline silhouette */}
          <rect x="8" y="64" width="32" height="58" rx="2" fill="#C7E4F5" />
          <rect x="44" y="46" width="38" height="76" rx="2" fill="#CBE7F7" />
          <rect x="90" y="70" width="32" height="52" rx="2" fill="#C3E1F3" />
          <rect x="130" y="54" width="36" height="68" rx="2" fill="#CBE7F7" />
          <rect x="174" y="34" width="46" height="88" rx="2" fill="#C2E0F3" />
          <rect x="228" y="60" width="34" height="62" rx="2" fill="#CBE7F7" />
          <rect x="268" y="50" width="42" height="72" rx="2" fill="#C3E1F3" />
          <rect x="316" y="42" width="36" height="80" rx="2" fill="#CBE7F7" />

          {/* Building windows */}
          <g fill="#E4F4FC">
            <rect x="52" y="55" width="5" height="6" rx="1" />
            <rect x="63" y="55" width="5" height="6" rx="1" />
            <rect x="52" y="67" width="5" height="6" rx="1" />
            <rect x="63" y="67" width="5" height="6" rx="1" />
            <rect x="184" y="44" width="6" height="6" rx="1" />
            <rect x="196" y="44" width="6" height="6" rx="1" />
            <rect x="184" y="56" width="6" height="6" rx="1" />
            <rect x="196" y="56" width="6" height="6" rx="1" />
            <rect x="278" y="60" width="5" height="6" rx="1" />
            <rect x="290" y="60" width="5" height="6" rx="1" />
            <rect x="325" y="52" width="5" height="6" rx="1" />
            <rect x="336" y="52" width="5" height="6" rx="1" />
          </g>

          {/* Road */}
          <rect x="0" y="114" width="360" height="42" fill="#E2E5EA" />
          <line x1="0" y1="114" x2="360" y2="114" stroke="#D3D8E0" strokeWidth="2" />
          <g fill="#FFFFFF" opacity="0.9">
            <rect x="16" y="131" width="22" height="3.5" rx="1.75" />
            <rect x="56" y="131" width="22" height="3.5" rx="1.75" />
            <rect x="96" y="131" width="22" height="3.5" rx="1.75" />
            <rect x="242" y="131" width="22" height="3.5" rx="1.75" />
            <rect x="282" y="131" width="22" height="3.5" rx="1.75" />
            <rect x="322" y="131" width="22" height="3.5" rx="1.75" />
          </g>

          {/* Ground shadow */}
          <ellipse cx="180" cy="133" rx="56" ry="5.5" fill="#C4C9D2" />

          {/* Speed lines */}
          <line x1="234" y1="74" x2="262" y2="74" stroke="#334155" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
          <line x1="242" y1="84" x2="274" y2="84" stroke="#334155" strokeWidth="2" strokeLinecap="round" opacity="0.45" />

          {/* Delivery Scooter & Rider */}
          <g transform="translate(114, 24)">
            {/* Wheels */}
            <circle cx="34" cy="96" r="13.5" fill="#1E293B" />
            <circle cx="34" cy="96" r="6" fill="#CBD5E1" />
            <circle cx="102" cy="96" r="13.5" fill="#1E293B" />
            <circle cx="102" cy="96" r="6" fill="#CBD5E1" />

            {/* Delivery box on back */}
            <rect x="85" y="55" width="32" height="27" rx="5" fill="#FFFFFF" stroke="#334155" strokeWidth="2.5" />
            <path d="M94 64h14M94 71h10" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" />

            {/* Scooter body */}
            <path
              d="M28 94c0-17 12-30 22-30h9l-4 28h28c4-11 13-17 26-17 9 0 15 4 19 11l-12 8H28z"
              fill="#FFFFFF"
              stroke="#334155"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <path d="M29 86h23l-3 8H28z" fill="#10B981" />
            {/* Headlight & handlebars */}
            <circle cx="29" cy="61" r="6" fill="#10B981" stroke="#334155" strokeWidth="2.2" />
            <circle cx="27" cy="61" r="2.5" fill="#FEF08A" />
            <path d="M44 55l-7 8" stroke="#334155" strokeWidth="3" strokeLinecap="round" />

            {/* Rider body & legs */}
            <path
              d="M67 48c7 0 13 6 13 15v14H61V58c0-6 2.5-10 6-10z"
              fill="#10B981"
              stroke="#334155"
              strokeWidth="2.5"
            />
            <path
              d="M61 74h18l-8 18H56z"
              fill="#1E3A8A"
              stroke="#334155"
              strokeWidth="2.3"
              strokeLinejoin="round"
            />
            {/* Arm reaching handlebar */}
            <path
              d="M68 57l-17 4"
              stroke="#FFFFFF"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
            <path
              d="M68 57l-17 4"
              stroke="#334155"
              strokeWidth="2.3"
              strokeLinecap="round"
            />

            {/* Helmet & cheerful face */}
            <circle cx="67" cy="27" r="21" fill="#10B981" stroke="#334155" strokeWidth="2.5" />
            <path d="M48 25c2-11 11-18 22-18 8 0 15 5 18 12-5-2-10-3-16-3-9 0-17 4-24 9z" fill="#FFFFFF" opacity="0.28" />
            <circle cx="61" cy="29" r="13.5" fill="#FFFFFF" stroke="#334155" strokeWidth="2.2" />
            {/* Face details */}
            <circle cx="55.5" cy="27.5" r="2.1" fill="#1E293B" />
            <circle cx="65.5" cy="27.5" r="2.1" fill="#1E293B" />
            <circle cx="52" cy="31" r="2.3" fill="#FDA4AF" opacity="0.7" />
            <circle cx="68.5" cy="31" r="2.3" fill="#FDA4AF" opacity="0.7" />
            <path d="M56.5 33.5c2 3.2 6.5 3.2 8.5 0z" fill="#FB7185" stroke="#1E293B" strokeWidth="1.5" />
            {/* Sparkle */}
            <path d="M97 18l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#FACC15" />
          </g>
        </svg>
      </div>
    );
  }

  if (status === 'preparing' || status === 'accepted') {
    const isAccepted = status === 'accepted';
    return (
      <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#F9F3DA] select-none">
        <svg
          viewBox="0 0 360 156"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          {/* Warm cream kitchen backdrop */}
          <rect width="360" height="156" fill="#F9F3DA" />
          {/* Subtle brick wall tiles */}
          <rect x="64" y="14" width="24" height="8" rx="2" fill="#F1E7C1" />
          <rect x="310" y="54" width="28" height="8" rx="2" fill="#F1E7C1" />
          <rect x="322" y="66" width="20" height="8" rx="2" fill="#F1E7C1" />

          {/* Hanging pendant lamps */}
          <line x1="274" y1="0" x2="274" y2="28" stroke="#ECE0B4" strokeWidth="3" />
          <path d="M254 44l20-18 20 18z" fill="#EFE4BA" />
          <line x1="322" y1="0" x2="322" y2="14" stroke="#ECE0B4" strokeWidth="3" />
          <path d="M306 28l16-14 16 14z" fill="#EFE4BA" />

          {/* Kitchen utensil rack */}
          <rect x="36" y="34" width="76" height="6" rx="3" fill="#EFE4BA" />
          <line x1="48" y1="40" x2="48" y2="68" stroke="#EFE4BA" strokeWidth="3" strokeLinecap="round" />
          <circle cx="48" cy="73" r="6" fill="#EFE4BA" />
          <line x1="72" y1="40" x2="72" y2="64" stroke="#EFE4BA" strokeWidth="3" strokeLinecap="round" />
          <rect x="65" y="64" width="14" height="15" rx="3" fill="#EFE4BA" />
          <line x1="96" y1="40" x2="96" y2="62" stroke="#EFE4BA" strokeWidth="3" strokeLinecap="round" />
          <ellipse cx="96" cy="70" rx="6" ry="9" fill="#EFE4BA" />

          {/* Countertop strip */}
          <rect x="0" y="110" width="360" height="46" fill="#F1E5BA" />
          <line x1="0" y1="110" x2="360" y2="110" stroke="#E7D8A4" strokeWidth="2" />

          {/* Shadow under pot */}
          <ellipse cx="180" cy="127" rx="54" ry="5.5" fill="#DECFA0" />

          {/* Ladle behind pot */}
          <path
            d="M150 66L134 26c-2-5 4-8 6-3l17 41"
            fill="#1E293B"
          />

          {/* Floating veggies & spice shaker */}
          <g>
            {/* Green herb leaf */}
            <path
              d="M138 56c-6-4-7-11-2-15 5-4 12-1 13 6-4 1-7 4-11 9z"
              fill="#22C55E"
              stroke="#166534"
              strokeWidth="1.5"
            />
            {/* Tomato wedge */}
            <path
              d="M162 48c3-7 11-9 16-4l-11 13c-4-2-6-5-5-9z"
              fill="#EF4444"
              stroke="#991B1B"
              strokeWidth="1.5"
            />
            {/* Mushroom */}
            <path
              d="M178 30c0-5 5-8 10-7s7 5 6 9l-5 1v4h-6v-4l-5-3z"
              fill="#FDE68A"
              stroke="#92400E"
              strokeWidth="1.5"
            />
            {/* Seasoning shaker */}
            <g transform="translate(204, 24) rotate(32)">
              <rect x="0" y="8" width="16" height="24" rx="4" fill="#FFFFFF" stroke="#64748B" strokeWidth="2" />
              <rect x="2" y="2" width="12" height="7" rx="2" fill="#CBD5E1" stroke="#64748B" strokeWidth="2" />
              <circle cx="6" cy="36" r="1.3" fill="#94A3B8" />
              <circle cx="11" cy="39" r="1.3" fill="#94A3B8" />
            </g>
          </g>

          {/* Cooking Pot */}
          <g transform="translate(120, 62)">
            {/* Side handles */}
            <path d="M8 18c-8 0-10 8-2 10" fill="none" stroke="#1E293B" strokeWidth="5.5" strokeLinecap="round" />
            <path d="M112 18c8 0 10 8 2 10" fill="none" stroke="#1E293B" strokeWidth="5.5" strokeLinecap="round" />
            {/* Pot body */}
            <path
              d="M10 10h100l-6 44c-1.5 7-7.5 12-15 12H31c-7.5 0-13.5-5-15-12L10 10z"
              fill="#FFFFFF"
              stroke="#334155"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            {/* Pot rim */}
            <ellipse cx="60" cy="10" rx="51" ry="7.5" fill="#E2E8F0" stroke="#334155" strokeWidth="2.4" />
            <ellipse cx="60" cy="10" rx="43" ry="4.5" fill="#F8FAFC" />

            {/* Subtle badge if accepted vs preparing */}
            {isAccepted && (
              <g transform="translate(88, 36)">
                <circle cx="12" cy="12" r="12" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.5" />
                <path d="M7 12.5l3.5 3.5 6.5-7" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}
          </g>
        </svg>
      </div>
    );
  }

  if (status === 'ready_for_pickup') {
    return (
      <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#E5F7EE] select-none">
        <svg
          viewBox="0 0 360 156"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <rect width="360" height="156" fill="#E5F7EE" />
          <rect x="0" y="112" width="360" height="44" fill="#D1EFE0" />
          <ellipse cx="180" cy="125" rx="54" ry="5.5" fill="#B5DFCA" />

          {/* Steam waves */}
          <path d="M164 34c-3-6 3-10 0-16" fill="none" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" opacity="0.55" />
          <path d="M180 30c-3-6 3-10 0-16" fill="none" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
          <path d="M196 34c-3-6 3-10 0-16" fill="none" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" opacity="0.55" />

          {/* Kraft Takeaway Food Bag */}
          <g transform="translate(138, 44)">
            <path d="M22 14c0-9 6-14 14-14s14 5 14 14" fill="none" stroke="#92400E" strokeWidth="3" strokeLinecap="round" />
            <rect x="6" y="14" width="60" height="64" rx="8" fill="#FDE68A" stroke="#334155" strokeWidth="2.5" />
            <path d="M6 26h60" stroke="#F59E0B" strokeWidth="2" opacity="0.5" />
            <circle cx="36" cy="48" r="13" fill="#10B981" />
            <path d="M30 48.5l4 4 8-8.5" fill="none" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>

          {/* Ready Scooter / Pickup Bell accent */}
          <g transform="translate(212, 82)">
            <circle cx="20" cy="20" r="18" fill="#FFFFFF" stroke="#10B981" strokeWidth="2.4" />
            {orderMode === 'delivery' ? (
              <path d="M12 24h16M14 20l3-5h6l2 5" fill="none" stroke="#0F766E" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <path d="M13 24h14M16 24v-5a4 4 0 0 1 8 0v5" fill="none" stroke="#0F766E" strokeWidth="2.2" strokeLinecap="round" />
            )}
          </g>
        </svg>
      </div>
    );
  }

  if (status === 'completed') {
    return (
      <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#E2F9EE] select-none">
        <svg
          viewBox="0 0 360 156"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <rect width="360" height="156" fill="#E2F9EE" />
          <circle cx="180" cy="76" r="52" fill="#CCF3E1" />
          <circle cx="180" cy="76" r="36" fill="#10B981" stroke="#FFFFFF" strokeWidth="4" />
          <path d="M164 76l11 11 22-22" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          {/* Sparkles */}
          <path d="M118 42l2.5 5 5 2.5-5 2.5-2.5 5-2.5-5-5-2.5 5-2.5z" fill="#FACC15" />
          <path d="M244 48l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#FACC15" />
          <circle cx="232" cy="102" r="4" fill="#34D399" />
          <circle cx="128" cy="104" r="3.5" fill="#34D399" />
        </svg>
      </div>
    );
  }

  if (status === 'cancelled') {
    return (
      <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#FCECEF] select-none">
        <svg
          viewBox="0 0 360 156"
          className="w-full h-full object-cover"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <rect width="360" height="156" fill="#FCECEF" />
          <circle cx="180" cy="76" r="48" fill="#F9DCE2" />
          <rect x="150" y="42" width="60" height="70" rx="8" fill="#FFFFFF" stroke="#E11D48" strokeWidth="2.4" />
          <path d="M163 60h34M163 72h22" stroke="#FDA4AF" strokeWidth="3" strokeLinecap="round" />
          <circle cx="196" cy="94" r="14" fill="#E11D48" stroke="#FFFFFF" strokeWidth="2.5" />
          <path d="M191 89l10 10M201 89l-10 10" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  // Pending (Waiting for store confirmation)
  return (
    <div className="relative h-36 sm:h-40 w-full overflow-hidden bg-[#FEF3E2] select-none">
      <svg
        viewBox="0 0 360 156"
        className="w-full h-full object-cover"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <rect width="360" height="156" fill="#FEF3E2" />
        <rect x="0" y="112" width="360" height="44" fill="#FBE6C7" />
        <ellipse cx="180" cy="124" rx="52" ry="5" fill="#ECCFA4" />

        {/* Storefront counter + Order ticket */}
        <g transform="translate(132, 30)">
          {/* Order receipt card */}
          <rect x="16" y="18" width="64" height="72" rx="8" fill="#FFFFFF" stroke="#334155" strokeWidth="2.4" />
          <path d="M28 36h40M28 48h32M28 60h24" stroke="#CBD5E1" strokeWidth="3.5" strokeLinecap="round" />
          {/* Amber waiting clock badge */}
          <circle cx="76" cy="76" r="16" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="3" />
          <path d="M76 68v8l5 3" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          {/* Notification sound arcs */}
          <path d="M6 34c-4 6-4 14 0 20" fill="none" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M90 34c4 6 4 14 0 20" fill="none" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
};

interface TrackingCardProps {
  order: OnlineOrderDoc;
  lang: Language;
  estimatedPrepMinutes?: number;
  storePhoneHref: string | null;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onReorder: () => void;
  cancelConfirmOrderId: string | null;
  cancellingOrderId: string | null;
  onRequestCancel: (orderId: string) => void;
  onConfirmCancel: (orderId: string) => void;
  onAbortCancel: () => void;
}

export const CustomerOrderTrackingCard: React.FC<TrackingCardProps> = ({
  order,
  lang,
  estimatedPrepMinutes = 20,
  storePhoneHref,
  isExpanded,
  onToggleExpand,
  onReorder,
  cancelConfirmOrderId,
  cancellingOrderId,
  onRequestCancel,
  onConfirmCancel,
  onAbortCancel,
}) => {
  const created = toDateSafe(order.createdAt);
  const { canCancel } = canCustomerCancelOrder(order);
  const isCancelling = cancellingOrderId === order.id;
  const isCompleted = order.status === 'completed';
  const isCancelled = order.status === 'cancelled';
  const isUnfinished = !isCompleted && !isCancelled;
  const totalItemCount = order.items.reduce((sum, it) => sum + (it.quantity || 1), 0);
  const stepIndex = resolveOrderTrackingStepIndex(order.status);

  const prepMins = Math.max(5, estimatedPrepMinutes || 20);

  const headline = (() => {
    switch (order.status) {
      case 'pending':
        return lang === 'th' ? 'รอร้านยืนยันคำสั่งซื้อ' : 'Waiting for confirmation';
      case 'accepted':
        return lang === 'th' ? 'ร้านรับออเดอร์แล้ว' : 'Order accepted';
      case 'preparing':
        return lang === 'th' ? 'กำลังปรุงอาหาร' : 'Preparing order';
      case 'ready_for_pickup':
        return order.orderMode === 'delivery'
          ? lang === 'th'
            ? 'อาหารพร้อมแล้ว รอไรเดอร์รับ'
            : 'Ready for rider pickup'
          : lang === 'th'
          ? 'อาหารพร้อมรับที่ร้านแล้ว'
          : 'Ready for pickup';
      case 'out_for_delivery':
        return lang === 'th' ? 'กำลังเดินทางไปยังที่หมาย' : 'On the way to destination';
      case 'completed':
        return order.orderMode === 'delivery'
          ? lang === 'th'
            ? 'จัดส่งสำเร็จแล้ว'
            : 'Delivered'
          : lang === 'th'
          ? 'รับอาหารเรียบร้อยแล้ว'
          : 'Order completed';
      case 'cancelled':
        return lang === 'th' ? 'ยกเลิกคำสั่งซื้อแล้ว' : 'Order cancelled';
    }
  })();

  const subtitle = (() => {
    switch (order.status) {
      case 'pending':
        return lang === 'th'
          ? `ร้านกำลังตรวจสอบรายการ · ประมาณ ${prepMins} นาที`
          : `Store is reviewing your order · ~${prepMins} min`;
      case 'accepted':
        return lang === 'th'
          ? `${prepMins} นาที เตรียมอาหาร (โดยประมาณ)`
          : `${prepMins} min preparation (approx.)`;
      case 'preparing':
        return lang === 'th'
          ? `${prepMins} นาที ก่อนอาหารเสร็จ (โดยประมาณ)`
          : `${prepMins} min until ready (approx.)`;
      case 'ready_for_pickup':
        return order.orderMode === 'delivery'
          ? lang === 'th'
            ? 'กำลังรอไรเดอร์เข้ามารับอาหารที่ร้าน'
            : 'Waiting for rider to pick up your order'
          : lang === 'th'
          ? 'สามารถเข้ามารับอาหารที่เคาน์เตอร์ร้านได้เลย'
          : 'You can pick up your order at the store counter';
      case 'out_for_delivery':
        return order.riderName
          ? lang === 'th'
            ? `ไรเดอร์ ${order.riderName} กำลังนำอาหารไปส่ง`
            : `Rider ${order.riderName} is on the way`
          : lang === 'th'
          ? `10 นาที ก่อนจะถึงที่หมาย (โดยประมาณ)`
          : `10 min until arrival (approx.)`;
      case 'completed':
        return created
          ? `${created.toLocaleString(lang === 'th' ? 'th-TH' : 'en-US', {
              hour: '2-digit',
              minute: '2-digit',
              day: '2-digit',
              month: 'short',
            })}`
          : lang === 'th'
          ? 'เสร็จสมบูรณ์'
          : 'Completed';
      case 'cancelled':
        return (
          order.cancelReason ||
          (lang === 'th' ? 'คำสั่งซื้อนี้ถูกยกเลิกแล้ว' : 'This order has been cancelled')
        );
    }
  })();

  const headlineColorClass = isCancelled
    ? 'text-rose-700'
    : order.status === 'pending'
    ? 'text-amber-800'
    : 'text-teal-800';

  return (
    <article className="bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Top Status Scene Illustration */}
      <OrderStatusSceneArtwork status={order.status} orderMode={order.orderMode} />

      {/* Overlapping White Tracking Sheet */}
      <div className="relative z-10 -mt-4 rounded-t-2xl bg-white px-4 pt-2.5 pb-4 space-y-3">
        {/* Centered Grab Handle */}
        <div className="w-9 h-1 rounded-full bg-slate-200 mx-auto" aria-hidden="true" />

        {/* Status Title + Subtitle + Expand Button */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className={`text-[18px] font-extrabold tracking-tight leading-snug ${headlineColorClass}`}>
              {headline}
            </h4>
            <p className="text-xs font-medium text-slate-500 mt-0.5">{subtitle}</p>
          </div>

          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={onToggleExpand}
            className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
          >
            <span>
              {isExpanded
                ? lang === 'th'
                  ? 'ซ่อน'
                  : 'Hide'
                : lang === 'th'
                ? 'ดูรายการ'
                : 'Items'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        {/* 4-Step Icon Horizontal Timeline (Matches reference screenshot) */}
        {!isCancelled && (
          <div className="flex items-center gap-2 pt-0.5" aria-label={lang === 'th' ? 'ขั้นตอนสถานะออเดอร์' : 'Order progress steps'}>
            {/* Step 1: Store / Order Received */}
            <div
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                stepIndex >= 0
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-300'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
            </div>

            <div
              className={`h-[3px] flex-1 rounded-full transition-colors ${
                stepIndex >= 1 ? 'bg-emerald-400' : 'bg-slate-200'
              }`}
            />

            {/* Step 2: Cooking Pot */}
            <div
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                stepIndex >= 1
                  ? 'text-teal-700'
                  : 'text-slate-300'
              }`}
            >
              <CookingPotStepIcon className="w-4.5 h-4.5" />
            </div>

            <div
              className={`h-[3px] flex-1 rounded-full transition-colors ${
                stepIndex >= 2 ? 'bg-emerald-400' : 'bg-slate-200'
              }`}
            />

            {/* Step 3: Delivery Motorcycle OR Pickup Bag */}
            <div
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                stepIndex >= 2
                  ? 'text-teal-700'
                  : 'text-slate-300'
              }`}
            >
              {order.orderMode === 'delivery' ? (
                <DeliveryMotorcycleIcon className="w-4.5 h-4.5" />
              ) : (
                <ShoppingBag className="w-4 h-4" />
              )}
            </div>

            <div
              className={`h-[3px] flex-1 rounded-full transition-colors ${
                stepIndex >= 3 ? 'bg-emerald-400' : 'bg-slate-200'
              }`}
            />

            {/* Step 4: Destination Pin / Completed */}
            <div
              className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                stepIndex >= 3
                  ? 'text-emerald-600'
                  : 'text-slate-300'
              }`}
            >
              {order.orderMode === 'delivery' ? (
                <MapPin className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </div>
          </div>
        )}

        {/* Quiet Order Reference Number + Mode & Item Count */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
          <span>
            {lang === 'th' ? 'เลขคำสั่ง' : 'Order no.'} {order.orderNumber}
          </span>
          <span>
            {order.orderMode === 'delivery'
              ? lang === 'th'
                ? 'เดลิเวอรี'
                : 'Delivery'
              : lang === 'th'
              ? 'รับที่ร้าน'
              : 'Pickup'}{' '}
            · {lang === 'th' ? `${totalItemCount} รายการ` : `${totalItemCount} items`}
          </span>
        </div>

        {/* Expandable Items & Address Detail */}
        {isExpanded && (
          <div className="text-xs text-slate-700 space-y-1.5 border-t border-slate-100 pt-2.5">
            {order.items.map((it, i) => (
              <div key={i} className="space-y-0.5">
                <div className="flex justify-between gap-2">
                  <span>
                    {it.quantity}x {it.dishName}
                    {it.variantName && it.variantName !== 'Standard'
                      ? ` (${it.variantName})`
                      : ''}
                  </span>
                  <span className="font-semibold tabular-nums">
                    ฿{formatMoney(it.unitPrice * it.quantity)}
                  </span>
                </div>
                {it.options && it.options.length > 0 && (
                  <div className="text-[11px] text-slate-500 pl-3">
                    + {it.options.map((o) => o.choiceName).join(', ')}
                  </div>
                )}
                {it.notes && (
                  <div className="text-[11px] text-amber-700 pl-3">* {it.notes}</div>
                )}
              </div>
            ))}
            {order.orderMode === 'delivery' && order.deliveryFee > 0 && (
              <div className="flex justify-between text-slate-500 pt-1">
                <span>{lang === 'th' ? 'ค่าจัดส่ง' : 'Delivery Fee'}</span>
                <span className="tabular-nums">฿{formatMoney(order.deliveryFee)}</span>
              </div>
            )}
            {order.orderMode === 'delivery' && order.deliveryAddress && (
              <div className="text-[11px] text-slate-500 pt-1 flex items-start gap-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>{order.deliveryAddress}</span>
              </div>
            )}
            {order.customerNote && (
              <div className="text-[11px] text-amber-700 font-medium">
                * {order.customerNote}
              </div>
            )}
          </div>
        )}

        {/* Total & Actions Footer (No 2-minute countdown timer) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
          <div className="text-sm font-black text-orange-600 tabular-nums">
            {lang === 'th' ? 'รวม ' : 'Total '}฿{formatMoney(order.totalAmount)}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isUnfinished && storePhoneHref && (
              <a
                href={storePhoneHref}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>{lang === 'th' ? 'ติดต่อร้าน' : 'Call Store'}</span>
              </a>
            )}

            {isCompleted && (
              <button
                type="button"
                onClick={onReorder}
                className="px-2.5 py-1.5 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{lang === 'th' ? 'สั่งซื้ออีกครั้ง' : 'Order Again'}</span>
              </button>
            )}

            {canCancel && (
              cancelConfirmOrderId === order.id ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={() => onConfirmCancel(order.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                  >
                    {isCancelling
                      ? lang === 'th'
                        ? 'กำลังยกเลิก...'
                        : 'Cancelling...'
                      : lang === 'th'
                      ? 'ยืนยันยกเลิก'
                      : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={onAbortCancel}
                    className="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    {lang === 'th' ? 'ไม่' : 'No'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onRequestCancel(order.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{lang === 'th' ? 'ยกเลิก' : 'Cancel'}</span>
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
