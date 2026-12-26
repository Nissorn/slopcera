import type { APIRoute } from 'astro';
import skill from '../../../skills/slopsera-course/SKILL.md?raw';

export const prerender = true;

export const GET: APIRoute = () => new Response(skill, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
