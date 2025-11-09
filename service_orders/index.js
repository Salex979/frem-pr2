const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 8000;

app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

// Обновленная имитация БД заказов
let fakeOrdersDb = {};
let currentId = 1;

// Статусы заказов
const ORDER_STATUS = {
    CREATED: 'created',
    IN_PROGRESS: 'in_progress', 
    COMPLETED: 'completed',
    CANCELLED: 'cancelled'
};

// Middleware для проверки JWT
const authenticateToken = (req, res, next) => {
    // Публичные маршруты (должны быть доступны без аутентификации)
    const publicRoutes = ['/orders/health', '/orders/status'];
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

// Проверка прав на заказ
const checkOrderPermission = (req, res, next) => {
    const orderId = parseInt(req.params.orderId);
    const order = fakeOrdersDb[orderId];

    if (!order) {
        return res.status(404).json({ 
            success: false,
            error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' }
        });
    }

    // Админ может всё, пользователь - только свои заказы
    if (!req.user.roles.includes('admin') && order.userId !== req.user.id) {
        return res.status(403).json({ 
            success: false,
            error: { code: 'ACCESS_DENIED', message: 'Access to this order denied' }
        });
    }

    req.order = order;
    next();
};

// ==================== ЭНДПОИНТЫ ====================

// Health checks (БЕЗ аутентификации)
app.get('/orders/health', (req, res) => {
    res.json({
        success: true,
        data: {
            status: 'OK',
            service: 'Orders Service', 
            timestamp: new Date().toISOString()
        }
    });
});

app.get('/orders/status', (req, res) => {
    res.json({
        success: true,
        data: { status: 'Orders service is running' }
    });
});

// Создание заказа
app.post('/orders', authenticateToken, (req, res) => {
    try {
        const { items, total } = req.body;

        // Валидация
        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ 
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Items array is required' }
            });
        }
        if (!total || total <= 0) {
            return res.status(400).json({ 
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Valid total amount is required' }
            });
        }

        const orderId = currentId++;

        const newOrder = {
            id: orderId,
            userId: req.user.id,
            items: items,
            total: total,
            status: ORDER_STATUS.CREATED,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        fakeOrdersDb[orderId] = newOrder;

        console.log(`EVENT: Order created - ID: ${orderId}, User: ${req.user.id}`);

        res.status(201).json({
            success: true,
            data: newOrder
        });

    } catch (error) {
        console.error('Order creation error:', error);
        res.status(500).json({ 
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Order creation failed' }
        });
    }
});

// Получение заказа по ID
app.get('/orders/:orderId', authenticateToken, checkOrderPermission, (req, res) => {
    res.json({
        success: true,
        data: req.order
    });
});

// Список заказов
app.get('/orders', authenticateToken, (req, res) => {
    try {
        const { page = 1, limit = 10, status } = req.query;
        
        let orders = Object.values(fakeOrdersDb);

        // Фильтрация: пользователь видит только свои заказы, админ - все
        if (!req.user.roles.includes('admin')) {
            orders = orders.filter(order => order.userId === req.user.id);
        }

        // Фильтрация по статусу
        if (status) {
            orders = orders.filter(order => order.status === status);
        }

        // Сортировка по дате создания (новые first)
        orders.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        // Пагинация
        const startIndex = (page - 1) * limit;
        const endIndex = page * limit;
        const paginatedOrders = orders.slice(startIndex, endIndex);

        res.json({
            success: true,
            data: paginatedOrders,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total: orders.length,
                totalPages: Math.ceil(orders.length / limit)
            }
        });
    } catch (error) {
        console.error('Get orders error:', error);
        res.status(500).json({ 
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Failed to get orders' }
        });
    }
});

// Обновление статуса заказа
app.patch('/orders/:orderId/status', authenticateToken, checkOrderPermission, (req, res) => {
    try {
        const { status } = req.body;

        if (!Object.values(ORDER_STATUS).includes(status)) {
            return res.status(400).json({ 
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid status' }
            });
        }

        // Обновление статуса
        fakeOrdersDb[req.order.id].status = status;
        fakeOrdersDb[req.order.id].updated_at = new Date().toISOString();

        console.log(`EVENT: Order status updated - ID: ${req.order.id}, New Status: ${status}`);

        res.json({
            success: true,
            data: fakeOrdersDb[req.order.id]
        });
    } catch (error) {
        console.error('Update status error:', error);
        res.status(500).json({ 
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Failed to update order status' }
        });
    }
});

// Удаление/отмена заказа
app.delete('/orders/:orderId', authenticateToken, checkOrderPermission, (req, res) => {
    try {
        // Отмена заказа (только для статуса created)
        if (req.order.status !== ORDER_STATUS.CREATED) {
            return res.status(400).json({ 
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'Only orders with "created" status can be cancelled' }
            });
        }

        fakeOrdersDb[req.order.id].status = ORDER_STATUS.CANCELLED;
        fakeOrdersDb[req.order.id].updated_at = new Date().toISOString();

        console.log(`EVENT: Order cancelled - ID: ${req.order.id}`);

        res.json({
            success: true,
            data: { message: 'Order cancelled successfully' }
        });
    } catch (error) {
        console.error('Delete order error:', error);
        res.status(500).json({ 
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Failed to cancel order' }
        });
    }
});

// Обновление заказа (для обратной совместимости)
app.put('/orders/:orderId', authenticateToken, checkOrderPermission, (req, res) => {
    try {
        const orderData = req.body;

        fakeOrdersDb[req.order.id] = {
            ...req.order,
            ...orderData,
            updated_at: new Date().toISOString()
        };

        res.json({
            success: true,
            data: fakeOrdersDb[req.order.id]
        });
    } catch (error) {
        console.error('Update order error:', error);
        res.status(500).json({ 
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Failed to update order' }
        });
    }
});

// Обработчик ошибок
app.use((error, req, res, next) => {
    console.error('Unhandled error:', error);
    res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error' }
    });
});

// Запуск сервера
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Orders service running on port ${PORT}`);
});

module.exports = app;