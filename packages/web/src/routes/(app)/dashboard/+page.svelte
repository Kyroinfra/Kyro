<script lang="ts">
    import PageHeader from "$lib/components/PageHeader.svelte";
    import Badge from "$lib/components/ui/Badge.svelte";
    import {
        Key,
        File,
        Usage,
        Settings,
        Collection,
        Chat,
    } from "$lib/components/icons";
    import { formatBytes } from "$lib/utils/format";

    interface Props {
        data: {
            stats: {
                totalRequests: number;
                totalStorage: number;
                totalBytesIn: number;
                totalBytesOut: number;
                activeApiKeys: number;
                totalMembers: number;
                storageLimit: number;
            };
            recentKeys: Array<{
                id: string;
                name: string;
                prefix: string;
                scopes: string[];
                lastUsedAt: string | null;
                revokedAt: string | null;
                createdAt: string;
            }>;
            members: Array<{
                id: string;
                email: string;
                role: string;
            }>;
        };
    }

    let { data }: Props = $props();
    let keysOpen = $state(false);

    const storageUsedPct = $derived(
        Math.min(
            100,
            Math.round(
                (data.stats.totalStorage / data.stats.storageLimit) * 100,
            ),
        ),
    );

    const storageColor = $derived(
        storageUsedPct >= 90
            ? "var(--color-danger)"
            : storageUsedPct >= 70
              ? "var(--color-warning)"
              : "var(--color-text-muted)",
    );

    const quickActions = [
        { href: "/dashboard/keys", label: "Create API Key", icon: Key },
        { href: "/dashboard/files", label: "Upload File", icon: File },
        {
            href: "/dashboard/collections",
            label: "New Collection",
            icon: Collection,
        },
        { href: "/dashboard/ask", label: "Ask Your Files", icon: Chat },
        { href: "/dashboard/usage", label: "View Analytics", icon: Usage },
        { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ];

    function lastUsedLabel(ts: string | null): string {
        if (!ts) return "never used";
        const diff = Date.now() - new Date(ts).getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 2) return "used just now";
        if (mins < 60) return `used ${mins}m ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `used ${hrs}h ago`;
        return `used ${Math.floor(hrs / 24)}d ago`;
    }
</script>

<svelte:head>
    <title>Dashboard - Kyro</title>
</svelte:head>

<div class="dashboard">
    <!-- <PageHeader command="dashboard.sh" /> -->

    <!-- Stats -->
    <section class="stats">
        <div class="stat">
            <span class="stat-label">API keys</span>
            <span class="stat-value">{data.stats.activeApiKeys}</span>
            <span class="stat-sub">active</span>
        </div>

        <div class="stat">
            <span class="stat-label">Requests</span>
            <span class="stat-value"
                >{data.stats.totalRequests.toLocaleString()}</span
            >
            <span class="stat-sub">all time</span>
        </div>

        <div class="stat">
            <span class="stat-label">Storage</span>
            <span class="stat-value"
                >{formatBytes(data.stats.totalStorage)}</span
            >
            <span class="stat-sub" style="color: {storageColor}">
                {storageUsedPct}% of {formatBytes(data.stats.storageLimit)}
            </span>
            <div class="bar">
                <div
                    class="bar-fill"
                    style="width: {storageUsedPct}%; background: {storageColor}"
                ></div>
            </div>
        </div>

        <div class="stat">
            <span class="stat-label">Members</span>
            <span class="stat-value">{data.stats.totalMembers}</span>
            {#if data.members.length > 0}
                <span class="stat-sub"
                    >{data.members[0].role}{data.stats.totalMembers > 1
                        ? ` + ${data.stats.totalMembers - 1} more`
                        : ""}</span
                >
            {:else}
                <span class="stat-sub">in your org</span>
            {/if}
        </div>
    </section>

    <!-- quick actions -->
    <section class="block">
        <div class="block-head">
            <h2>Quick actions</h2>
        </div>

        <div class="actions">
            {#each quickActions as action}
                <a href={action.href} class="action">
                    <action.icon size={14} />
                    <span>{action.label}</span>
                </a>
            {/each}
        </div>
    </section>
    <!-- API keys -->
    <section class="block">
        <div class="block-head">
            <button
                type="button"
                class="toggle"
                aria-expanded={keysOpen}
                aria-controls="keys-panel"
                onclick={() => (keysOpen = !keysOpen)}
            >
                <svg
                    class="chevron"
                    class:open={keysOpen}
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                >
                    <path d="M9 6l6 6-6 6" />
                </svg>
                <h2>API keys</h2>
            </button>
            <a href="/dashboard/keys">Manage</a>
        </div>

        {#if keysOpen}
            <div id="keys-panel">
                {#if data.recentKeys.length === 0}
                    <p class="empty">
                        No keys yet. <a href="/dashboard/keys">Create one</a>
                    </p>
                {:else}
                    <ul class="list">
                        {#each data.recentKeys as key}
                            <li class="row">
                                <div class="row-main">
                                    <span class="row-title">{key.name}</span>
                                    <span class="row-meta"
                                        >{key.prefix}*** · {lastUsedLabel(
                                            key.lastUsedAt,
                                        )}</span
                                    >
                                </div>
                                {#if key.revokedAt}
                                    <Badge variant="default">revoked</Badge>
                                {:else}
                                    <Badge variant="success">active</Badge>
                                {/if}
                            </li>
                        {/each}
                    </ul>
                {/if}
            </div>
        {/if}
    </section>

    <!-- Bandwidth -->
    <section class="block">
        <div class="block-head">
            <h2>Bandwidth</h2>
            <a href="/dashboard/usage">Details</a>
        </div>

        <ul class="list">
            <li class="row">
                <span class="row-meta">Data in</span>
                <span class="row-value"
                    >{formatBytes(data.stats.totalBytesIn)}</span
                >
            </li>
            <li class="row">
                <span class="row-meta">Data out</span>
                <span class="row-value"
                    >{formatBytes(data.stats.totalBytesOut)}</span
                >
            </li>
            <li class="row">
                <span class="row-meta">Total requests</span>
                <span class="row-value"
                    >{data.stats.totalRequests.toLocaleString()}</span
                >
            </li>
            <li class="row">
                <span class="row-meta">Storage left</span>
                <span class="row-value"
                    >{formatBytes(
                        Math.max(
                            0,
                            data.stats.storageLimit - data.stats.totalStorage,
                        ),
                    )}</span
                >
            </li>
        </ul>
    </section>
</div>

<style>
    .dashboard {
        --line: var(--color-border);
        max-width: 880px;
        display: flex;
        flex-direction: column;
        gap: var(--space-8);
        color: var(--color-text);
    }

    a {
        color: var(--color-text-dim);
    }
    a:hover {
        color: var(--color-text);
    }
    a:focus-visible {
        outline: 1px solid var(--color-text);
        outline-offset: 3px;
    }

    /* Stats */
    .stats {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        border-top: 1px solid var(--line);
        border-bottom: 1px solid var(--line);
    }

    .stat {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        padding: var(--space-5) var(--space-4);
        border-left: 1px solid var(--line);
    }
    .stat:first-child {
        border-left: none;
        padding-left: 0;
    }

    .stat-label {
        font-size: var(--font-size-sm);
        color: var(--color-text-muted);
    }

    .stat-value {
        font-size: clamp(24px, 3.5vw, 34px);
        font-weight: 600;
        letter-spacing: -0.02em;
        line-height: 1.1;
    }

    .stat-sub {
        font-size: var(--font-size-sm);
        color: var(--color-text-muted);
    }

    .bar {
        height: 2px;
        margin-top: var(--space-2);
        background: var(--line);
        overflow: hidden;
    }
    .bar-fill {
        height: 100%;
        transition: width 0.3s ease;
    }

    /* Blocks */
    .block-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        padding-bottom: var(--space-3);
        border-bottom: 1px solid var(--line);
    }

    h2 {
        font-size: var(--font-size-base);
        font-weight: 600;
    }

    .block-head a {
        font-size: var(--font-size-sm);
    }

    .list {
        list-style: none;
        margin: 0;
        padding: 0;
    }

    .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-4);
        padding: var(--space-3) 0;
        border-bottom: 1px solid var(--line);
    }

    .row-main {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
    }

    .row-title {
        font-size: var(--font-size-sm);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .row-meta {
        font-size: var(--font-size-sm);
        color: var(--color-text-muted);
    }

    .row-value {
        font-size: var(--font-size-sm);
        font-weight: 600;
    }

    .empty {
        padding: var(--space-4) 0;
        font-size: var(--font-size-sm);
        color: var(--color-text-muted);
    }

    /* Quick actions: parallelograms */
    .actions {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: var(--space-3);
        padding-top: var(--space-4);
    }

    .action {
        --slant: 14px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: var(--space-2);
        height: 44px;
        /* extra side padding keeps text clear of the slanted edges */
        padding-inline: calc(var(--space-4) + var(--slant));
        background: #fff;
        color: #000;
        border: none;
        border-radius: 0;
        text-decoration: none;
        font-size: var(--font-size-sm);
        /* parallelogram leaning right */
        clip-path: polygon(
            var(--slant) 0,
            100% 0,
            calc(100% - var(--slant)) 100%,
            0 100%
        );
        transition: background 0.15s ease;
    }
    /* override the global `a:hover` colour so text stays black */
    .action:hover,
    .action:focus-visible {
        color: #000;
        background: #e6e6e6;
        outline: none;
    }

    /* ── Squiggle underline on quick actions ── */
    .action span {
        position: relative;
    }

    .action span::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: -5px;
        height: 4px;
        background: #000; /* black to match the text on the white button */

        /* wave shape */
        -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='4' viewBox='0 0 8 4'%3E%3Cpath d='M0 2 Q2 0 4 2 T8 2' fill='none' stroke='black' stroke-width='1'/%3E%3C/svg%3E");
        mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='4' viewBox='0 0 8 4'%3E%3Cpath d='M0 2 Q2 0 4 2 T8 2' fill='none' stroke='black' stroke-width='1'/%3E%3C/svg%3E");
        -webkit-mask-repeat: repeat-x;
        mask-repeat: repeat-x;
        -webkit-mask-size: 8px 4px;
        mask-size: 8px 4px;

        /* hidden by default, revealed left → right */
        clip-path: inset(0 100% 0 0);
        transition: clip-path 0.25s ease;
        pointer-events: none;
    }

    .action:hover span::after,
    .action:focus-visible span::after {
        clip-path: inset(0 0 0 0);
        animation: squiggle-flow 0.6s linear infinite;
    }

    @keyframes squiggle-flow {
        from {
            -webkit-mask-position: 0 0;
            mask-position: 0 0;
        }
        to {
            -webkit-mask-position: 8px 0;
            mask-position: 8px 0;
        }
    }

    /* Responsive */
    @media (max-width: 860px) {
        .stats {
            grid-template-columns: repeat(2, 1fr);
        }
        .stat:nth-child(3) {
            border-left: none;
            padding-left: 0;
        }
        .stat:nth-child(n + 3) {
            border-top: 1px solid var(--line);
        }
        .actions {
            grid-template-columns: repeat(2, 1fr);
        }
    }

    @media (max-width: 540px) {
        .dashboard {
            gap: var(--space-6);
        }
        .actions {
            grid-template-columns: 1fr;
        }
    }

    .toggle {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        padding: 0;
        background: none;
        border: none;
        color: var(--color-text);
        font: inherit;
        cursor: pointer;
    }
    .toggle:focus-visible {
        outline: 1px solid var(--color-text);
        outline-offset: 3px;
    }

    .chevron {
        color: var(--color-text-muted);
        transition: transform 0.15s ease;
    }
    .chevron.open {
        transform: rotate(90deg);
    }

    @media (prefers-reduced-motion: reduce) {
        .chevron,
        .action {
            transition: none;
        }
    }
</style>
