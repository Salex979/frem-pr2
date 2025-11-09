const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 8000;

app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';
const SALT_ROUNDS = 10;

// Обновленная имитация БД с хешированными паролями
let fakeUsersDb = {};
let currentId = 1;

// Добавляем админа по умолчанию
const createDefaultAdmin = async () => {
    const hashedPassword = await bcrypt.hash('admin123', SALT_ROUNDS);
    fakeUsersDb[1] = {
        id: 1,
        email: 'admin@example.com',
        hashedPassword: hashedPassword,
        name: 'Admin',
        roles: ['admin', 'user'],
        created_at: new Date().toISOString()
    };
    currentId = 2;
};
createDefaultAdmin();

// Middleware для проверки JWT
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Access token required' });
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ error: 'Invalid token' });
        }
        req.user = user;
        next();
    });
};

// Middleware для проверки роли админа
const requireAdmin = (req, res, next) => {
    if (!req.user.roles.includes('admin')) {
        return res.status(403).json({ error: 'Admin access required' });
    }
    next();
};

// НОВЫЕ ЭНДПОИНТЫ ДЛЯ АУТЕНТИФИКАЦИИ
app.post('/auth/register', async (req, res) => {
    try {
        const { email, password, name } = req.body;

        // Валидация
        if (!email || !password || !name) {
            return res.status(400).json({ error: 'All fields are required' });
        }

        // Проверка существующего пользователя
        const existingUser = Object.values(fakeUsersDb).find(user => user.email === email);
        if (existingUser) {
            return res.status(409).json({ error: 'User already exists' });
        }

        // Хеширование пароля
        const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
        const userId = currentId++;

        const newUser = {
            id: userId,
            email,
            hashedPassword,
            name,
            roles: ['user'],
            created_at: new Date().toISOString()
        };

        fakeUsersDb[userId] = newUser;

        // Генерация JWT
        const token = jwt.sign(
            { id: userId, email: email, roles: ['user'] },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.status(201).json({
            success: true,
            data: {
                user: { id: userId, email, name, roles: ['user'] },
                token
            }
        });

    } catch (error) {
        res.status(500).json({ error: 'Registration failed' });
    }
});

app.post('/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password required' });
        }

        // Поиск пользователя
        const user = Object.values(fakeUsersDb).find(u => u.email === email);
        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Проверка пароля
        const validPassword = await bcrypt.compare(password, user.hashedPassword);
        if (!validPassword) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Генерация JWT
        const token = jwt.sign(
            { id: user.id, email: user.email, roles: user.roles },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.json({
            success: true,
            data: {
                user: { id: user.id, email: user.email, name: user.name, roles: user.roles },
                token
            }
        });

    } catch (error) {
        res.status(500).json({ error: 'Login failed' });
    }
});

// ОБНОВЛЕННЫЕ ЭНДПОИНТЫ
app.get('/users/me', authenticateToken, (req, res) => {
    const user = fakeUsersDb[req.user.id];
    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }

    res.json({
        success: true,
        data: {
            id: user.id,
            email: user.email,
            name: user.name,
            roles: user.roles,
            created_at: user.created_at
        }
    });
});

app.patch('/users/me', authenticateToken, (req, res) => {
    const { name } = req.body;
    const user = fakeUsersDb[req.user.id];

    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }

    if (name) user.name = name;
    user.updated_at = new Date().toISOString();

    res.json({
        success: true,
        data: {
            id: user.id,
            email: user.email,
            name: user.name,
            roles: user.roles
        }
    });
});

// АДМИНСКИЕ ЭНДПОИНТЫ
app.get('/users', authenticateToken, requireAdmin, (req, res) => {
    const { page = 1, limit = 10, email } = req.query;
    let users = Object.values(fakeUsersDb);

    // Фильтрация по email
    if (email) {
        users = users.filter(user => user.email.includes(email));
    }

    // Пагинация
    const startIndex = (page - 1) * limit;
    const endIndex = page * limit;
    const paginatedUsers = users.slice(startIndex, endIndex);

    // Убираем пароли из ответа
    const usersWithoutPasswords = paginatedUsers.map(user => ({
        id: user.id,
        email: user.email,
        name: user.name,
        roles: user.roles,
        created_at: user.created_at
    }));

    res.json({
        success: true,
        data: usersWithoutPasswords,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total: users.length,
            totalPages: Math.ceil(users.length / limit)
        }
    });
});

// Старые эндпоинты (оставляем для обратной совместимости, но защищаем)
app.get('/users/:userId', authenticateToken, (req, res) => {
    const userId = parseInt(req.params.userId);
    const user = fakeUsersDb[userId];

    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }

    // Пользователь может видеть только свой профиль, админ - все
    if (req.user.id !== userId && !req.user.roles.includes('admin')) {
        return res.status(403).json({ error: 'Access denied' });
    }

    res.json({
        success: true,
        data: {
            id: user.id,
            email: user.email,
            name: user.name,
            roles: user.roles
        }
    });
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Users service running on port ${PORT}`);
});