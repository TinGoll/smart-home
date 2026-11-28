import type { ReactNode } from 'react';
import Container from '@mui/material/Container';
import { NavLink } from 'react-router';
import styles from './home-header.module.css';

export function HomeHeader({ status }: { status?: ReactNode }) {
  return (
    <header className={styles.header}>
      <Container maxWidth="lg" className={styles.headerContent}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true"><span /></span>
          Smart Home
        </div>
        <nav className={styles.navigation} aria-label="Основная навигация">
          <NavLink to="/" end>Обзор</NavLink>
          <NavLink to="/rooms">Комнаты</NavLink>
          <NavLink to="/automations">Автоматизации</NavLink>
          <NavLink to="/scenes">Сцены</NavLink>
          <NavLink to="/history">История</NavLink>
        </nav>
        {status && <div className={styles.status}>{status}</div>}
      </Container>
    </header>
  );
}
