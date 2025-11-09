const express = require('express');
const cors = require('cors');
const axios = require('axios');
const CircuitBreaker = require('opossum');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 8000;

// Middleware
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

// Service URLs
const USERS_SERVICE_URL = 'http://service_users:8000';
const ORDERS_SERVICE_URL = 'http://service_orders:8000';

// Circuit Breaker configuration
const circuitOptions = {
    timeout: 3000,
    errorThresholdPercentage: 50,
    resetTimeout: 30000,
};

// Create circuit breakers for each service
const usersCircuit = new CircuitBreaker(async (url, options = {}) => {
    try {
        const response = await axios({
            url, 
            ...options,
            validateStatus: status => (status >= 200 && status < 300) || status === 404
        });
        return response.data;
    } catch (error) {
        if (error.response && error.response.status === 404) {
            return error.response.data;
        }
        throw error;
    }
}, circuitOptions);

const ordersCircuit = new CircuitBreaker(async (url, options = {}) => {
    try {
        const response = await axios({
            url, 
            ...options,
            validateStatus: status => (status >= 200 && status < 300) || status === 404
        });
        return response.data;
    } catch (error) {
        if (error.response && error.response.status === 404) {
            return error.response.data;
        }
        throw error;
    }
}, circuitOptions);

// Fallback functions
usersCircuit.fallback(() => ({ 
    success: false, 
    error: { code: 'SERVICE_UNAVAILABLE', message: 'Users service temporarily unavailable' } 
}));

ordersCircuit.fallback(() => ({ 
    success: false, 
    error: { code: 'SERVICE_UNAVAILABLE', message: 'Orders service temporarily unavailable' } 
}));

// Middleware для проверки JWT
const authenticateToken = (req, res, next) => {
    // Публичные маршруты
    const publicRoutes = [
        '/auth/register', 
        '/auth/login', 
        '/health', 
        '/status',
        '/users/health',
        '/orders/health'
    ];
    
    if (publicRoutes.includes(req.path)) {
        return next();
    }

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ 
            success: false, 
            error: { code: 'TOKEN_REQUIRED', message: 'Access token required' } 
        });
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ 
                success: false, 
                error: { code: 'INVALID_TOKEN', message: 'Invalid token' } 
            });
        }
        req.user = user;
        next();
    });
};

// Добавляем middleware authenticateToken
app.use(authenticateToken);

// ==================== АУТЕНТИФИКАЦИЯ ====================

// Регистрация
app.post('/auth/register', async (req, res) => {
    try {
        const result = await usersCircuit.fire(`${USERS_SERVICE_URL}/auth/register`, {
            method: 'POST',
            data: req.body
        });
        res.status(201).json(result);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Логин
app.post('/auth/login', async (req, res) => {
    try {
        const result = await usersCircuit.fire(`${USERS_SERVICE_URL}/auth/login`, {
            method: 'POST',
            data: req.body
        });
        res.json(result);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// ==================== ПОЛЬЗОВАТЕЛИ ====================

// Получить свой профиль
app.get('/users/me', async (req, res) => {
    try {
        const user = await usersCircuit.fire(`${USERS_SERVICE_URL}/users/me`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        res.json(user);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Обновить свой профиль
app.patch('/users/me', async (req, res) => {
    try {
        const user = await usersCircuit.fire(`${USERS_SERVICE_URL}/users/me`, {
            method: 'PATCH',
            headers: {
                'Authorization': req.headers['authorization']
            },
            data: req.body
        });
        res.json(user);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Получить пользователя по ID
app.get('/users/:userId', async (req, res) => {
    try {
        const user = await usersCircuit.fire(`${USERS_SERVICE_URL}/users/${req.params.userId}`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        
        if (user.error === 'User not found') {
            res.status(404).json(user);
        } else {
            res.json(user);
        }
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Список пользователей (только для админов)
app.get('/users', async (req, res) => {
    try {
        const users = await usersCircuit.fire(`${USERS_SERVICE_URL}/users`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        res.json(users);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// ==================== ЗАКАЗЫ ====================

// Создать заказ
app.post('/orders', async (req, res) => {
    try {
        const order = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders`, {
            method: 'POST',
            headers: {
                'Authorization': req.headers['authorization']
            },
            data: req.body
        });
        res.status(201).json(order);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Получить заказ по ID
app.get('/orders/:orderId', async (req, res) => {
    try {
        const order = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders/${req.params.orderId}`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        
        if (order.error === 'Order not found') {
            res.status(404).json(order);
        } else {
            res.json(order);
        }
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Список заказов
app.get('/orders', async (req, res) => {
    try {
        const orders = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Обновить статус заказа
app.patch('/orders/:orderId/status', async (req, res) => {
    try {
        const order = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders/${req.params.orderId}/status`, {
            method: 'PATCH',
            headers: {
                'Authorization': req.headers['authorization']
            },
            data: req.body
        });
        res.json(order);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// Отменить заказ
app.delete('/orders/:orderId', async (req, res) => {
    try {
        const result = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders/${req.params.orderId}`, {
            method: 'DELETE',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });
        res.json(result);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// ==================== AGGRECATION ====================

// Получить детали пользователя с его заказами
app.get('/users/:userId/details', async (req, res) => {
    try {
        const userId = req.params.userId;

        // Получить данные пользователя
        const userPromise = usersCircuit.fire(`${USERS_SERVICE_URL}/users/${userId}`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        });

        // Получить заказы пользователя
        const ordersPromise = ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders`, {
            method: 'GET',
            headers: {
                'Authorization': req.headers['authorization']
            }
        }).then(orders => {
            if (Array.isArray(orders.data)) {
                return orders.data.filter(order => order.userId == userId);
            }
            return [];
        });

        // Ожидаем оба запроса
        const [user, userOrders] = await Promise.all([userPromise, ordersPromise]);

        // Если пользователь не найден
        if (user.error === 'User not found') {
            return res.status(404).json(user);
        }

        // Возвращаем агрегированный ответ
        res.json({
            success: true,
            data: {
                user: user.data,
                orders: userOrders
            }
        });

    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } 
        });
    }
});

// ==================== HEALTH CHECKS ====================

// Health check шлюза
app.get('/health', (req, res) => {
    res.json({
        success: true,
        data: {
            status: 'API Gateway is running',
            timestamp: new Date().toISOString(),
            circuits: {
                users: {
                    status: usersCircuit.status,
                    stats: usersCircuit.stats
                },
                orders: {
                    status: ordersCircuit.status,
                    stats: ordersCircuit.stats
                }
            }
        }
    });
});

// Статус шлюза
app.get('/status', (req, res) => {
    res.json({
        success: true,
        data: { status: 'API Gateway is running' }
    });
});

// Health check пользователей через шлюз
app.get('/users/health', async (req, res) => {
    try {
        const health = await usersCircuit.fire(`${USERS_SERVICE_URL}/users/health`);
        res.json(health);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'SERVICE_UNAVAILABLE', message: 'Users service unavailable' } 
        });
    }
});

// Health check заказов через шлюз
app.get('/orders/health', async (req, res) => {
    try {
        const health = await ordersCircuit.fire(`${ORDERS_SERVICE_URL}/orders/health`);
        res.json(health);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: { code: 'SERVICE_UNAVAILABLE', message: 'Orders service unavailable' } 
        });
    }
});

// ==================== ЗАПУСК СЕРВЕРА ====================

app.listen(PORT, () => {
    console.log(`API Gateway running on port ${PORT}`);

    // Логирование событий Circuit Breaker
    usersCircuit.on('open', () => console.log('Users circuit breaker opened'));
    usersCircuit.on('close', () => console.log('Users circuit breaker closed'));
    usersCircuit.on('halfOpen', () => console.log('Users circuit breaker half-open'));

    ordersCircuit.on('open', () => console.log('Orders circuit breaker opened'));
    ordersCircuit.on('close', () => console.log('Orders circuit breaker closed'));
    ordersCircuit.on('halfOpen', () => console.log('Orders circuit breaker half-open'));
});

console.log('API Gateway initialized successfully');