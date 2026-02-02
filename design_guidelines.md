# Design Guidelines: Ultra-Modern Mobile-First Trading Application

## Design Approach

**Hybrid Approach: Fintech Reference + Carbon Design System**

Drawing inspiration from modern trading platforms (Robinhood, Coinbase, TradingView) combined with IBM Carbon Design System for data-intensive components. This approach balances mobile-first usability with the information density required for professional trading tools.

**Core Principles:**
- Mobile-first, touch-optimized interface
- Information hierarchy for rapid data scanning
- Minimal friction for critical actions
- Professional, trustworthy aesthetic
- Real-time data clarity

---

## Typography System

**Font Families:**
- Primary: Inter (via Google Fonts) - Clean, modern, excellent readability at all sizes
- Monospace: JetBrains Mono (via Google Fonts) - For numerical data, API keys, addresses

**Type Scale:**
- Headings (Page Titles): text-2xl to text-3xl, font-semibold
- Section Headers: text-xl, font-semibold
- Component Labels: text-sm, font-medium, uppercase tracking-wide
- Body Text: text-base, font-normal
- Data/Numbers: text-lg to text-2xl, font-mono, font-medium
- Captions/Metadata: text-xs to text-sm, font-normal
- Critical Alerts: text-base, font-semibold

**Hierarchy Rules:**
- Trading data (prices, P&L) uses larger, monospace typography
- Labels use compact uppercase with letter-spacing
- Status indicators pair with medium-weight sans-serif

---

## Layout System

**Spacing Primitives (Tailwind Units):**
Primary spacing: 2, 4, 6, 8, 12, 16
- Micro spacing (component internals): p-2, gap-2
- Standard spacing (between elements): p-4, gap-4, m-4
- Section spacing (major divisions): p-6, p-8
- Large spacing (page margins): p-8, p-12, p-16

**Grid System:**
- Mobile (base): Single column, full-width components
- Tablet (md:): 2-column layouts where appropriate (forms, cards)
- Desktop (lg:): Max-width container (max-w-7xl), 3-column data grids for dashboards

**Container Strategy:**
- Authentication/Setup Pages: max-w-md centered (mobile-optimized)
- Dashboard/Trading View: max-w-7xl with responsive padding
- Forms: max-w-lg for optimal completion

---

## Component Library

### Navigation (Mobile-First)

**Top Bar:**
- Fixed position with backdrop-blur effect
- Height: h-14 (56px)
- Logo/Brand: left-aligned, text-lg font-semibold
- Quick Actions: right-aligned icon buttons (notifications, settings)
- Includes connection status indicator (API connected/disconnected)

**Bottom Navigation (Mobile):**
- Fixed bottom bar with 4-5 primary actions
- Icon + label below (text-xs)
- Height: h-16 (64px)
- Active state with indicator bar or fill
- Options: Dashboard, Trades, Settings, Analytics, Alerts

**Side Navigation (Desktop lg:):**
- Collapsible sidebar, w-64 expanded
- Compact icon-only mode: w-16
- Organized sections with dividers

### Forms & Input Components

**API Key Management Form:**
- Card-based layout with generous padding (p-6)
- Input fields with floating labels
- Password-style masked inputs for secrets with reveal toggle
- "Copy to Clipboard" action buttons
- Validation states (success, error) with inline messaging
- "Test Connection" button with loading state

**Input Specifications:**
- Standard height: h-12
- Border radius: rounded-lg
- Focus ring: ring-2 with offset
- Label positioning: floating or top-aligned with text-sm
- Icons: left-aligned within input (pl-10)

### Data Display Components

**Trading Data Cards:**
- Elevated cards with rounded-xl borders
- Padding: p-6
- Grid layout for metrics: grid-cols-2 gap-4 on mobile, grid-cols-4 on desktop
- Each metric: Label (text-xs uppercase), Value (text-2xl font-mono font-semibold), Change indicator

**Table Component (Trading History):**
- Responsive: Horizontal scroll on mobile, full table on desktop
- Row height: h-14 for touch-friendly interaction
- Sticky header
- Alternating row treatment for scanning
- Monospace for numerical columns
- Status badges with rounded-full styling
- Columns: Timestamp, Pair, Type (Buy/Sell), Amount, Price, P&L, Status

**Real-Time Data Stream:**
- Compact list items (h-12)
- Auto-scroll with pause on hover
- Flash animation on new entries (brief highlight)
- Icon indicators for liquidation direction

### Status & Feedback

**Connection Status Badge:**
- Positioned in header
- Includes pulsing dot animation when active
- Text: "Connected" / "Disconnected"
- Size: text-xs with icon

**Alert/Toast Notifications:**
- Fixed position: top-4 right-4 on desktop, top-14 centered on mobile
- Max-width: max-w-sm
- Auto-dismiss after 5 seconds with progress bar
- Types: Success, Error, Warning, Info
- Includes icon + message + optional action button

**Loading States:**
- Skeleton loaders for data tables (shimmer effect)
- Spinner for async actions (size: h-5 w-5)
- Progress bars for multi-step processes

### Action Components

**Primary Button:**
- Height: h-12
- Padding: px-6
- Border radius: rounded-lg
- Font: text-base font-semibold
- Full-width on mobile, auto-width on desktop
- Loading state with spinner

**Secondary/Outline Button:**
- Same dimensions as primary
- Border width: border-2
- Hollow treatment

**Icon Buttons:**
- Size: h-10 w-10
- Rounded: rounded-full
- Used for quick actions, settings, delete/edit

**Floating Action Button (FAB) - Mobile:**
- Position: fixed bottom-20 right-4
- Size: h-14 w-14
- Rounded: rounded-full
- Shadow: shadow-lg
- Primary action: Quick trade or add position

### Dashboard Widgets

**Portfolio Summary Card:**
- Prominent placement at top
- Large value display (text-4xl font-mono)
- Percentage change with trend indicator
- Compact metadata below

**Quick Stats Grid:**
- 2x2 grid on mobile, 4 columns on desktop
- Each stat card: p-4, rounded-lg
- Icon, label, value hierarchy

**Chart Placeholder:**
- Aspect ratio: aspect-video or aspect-square
- Rounded corners: rounded-lg
- Placeholder text: "Chart integration point"
- Minimum height: min-h-64

---

## Page Layouts

### Setup/Onboarding Page
- Centered card layout: max-w-md
- Vertical spacing between sections: space-y-6
- Progress indicator at top (if multi-step)
- Header with logo and title
- Form sections with clear labels
- Primary CTA button at bottom
- Helper text with text-sm

### Dashboard (Main Trading View)
- Top navigation bar (h-14)
- Content area with max-w-7xl container
- Grid layout: 
  - Mobile: Single column stack
  - Desktop: 2/3 main content, 1/3 sidebar for live data
- Section headers with text-xl font-semibold, mb-4
- Card-based component organization with gap-6

### Trading History/Logs Page
- Full-width table on desktop
- Card-list on mobile (each trade as card)
- Filter bar at top with dropdown selects
- Pagination or infinite scroll at bottom
- Export button in header (icon + text)

### Settings Page
- Sectioned layout with space-y-8
- Each section: Header + description + form elements
- Card-based groupings: p-6, rounded-lg
- Dangerous actions (disconnect, delete) at bottom with warning treatment

---

## Iconography

**Icon Library:** Heroicons (via CDN)
- Outline style for navigation and non-critical actions
- Solid style for active states and primary actions
- Size: h-5 w-5 for inline, h-6 w-6 for standalone

**Key Icons:**
- API Key: Key icon
- Database: Database/Server icon
- Trading: TrendingUp/TrendingDown
- Settings: Cog
- Alerts: Bell
- Liquidation: Exclamation/Lightning
- Status: Check/X Circle
- Menu: Bars3
- Add: Plus

---

## Animations & Interactions

**Minimal Animation Strategy:**
- Transitions: transition-all duration-200 for state changes
- Hover states: slight scale or opacity change
- Loading: Simple spinner rotation
- New data: Brief flash/highlight (1-second fade)
- Page transitions: None (instant for trading speed)

**Touch Interactions (Mobile):**
- Swipe gestures for table rows (reveal delete/edit)
- Pull-to-refresh on data feeds
- Long-press for context menus

---

## Accessibility Standards

**Consistent Implementation:**
- Form labels properly associated with inputs
- ARIA labels for icon buttons
- Focus indicators visible on all interactive elements
- Touch targets minimum 44x44px
- Sufficient contrast for all text
- Screen reader announcements for real-time data updates
- Keyboard navigation support throughout

---

## Responsive Breakpoints

- Mobile: base (< 768px)
- Tablet: md (768px)
- Desktop: lg (1024px)
- Wide: xl (1280px)

**Mobile-First Approach:**
Build for mobile by default, enhance for larger screens. Critical trading actions always accessible within thumb reach on mobile devices.

---

This design system creates a professional, trustworthy trading interface optimized for mobile use while scaling elegantly to desktop. The focus on data clarity, touch-friendly interactions, and minimal friction aligns with the needs of active traders monitoring liquidations and executing counter-trades.