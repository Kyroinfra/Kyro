<script lang="ts">
    interface Props {
        size?: number;
        color?: string;
    }

    let { size = 18, color = "currentColor" }: Props = $props();
</script>

<svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
>
    <path d="M2 14 C5 6, 9 6, 12 13 C15 6, 19 6, 22 14" />
</svg>
